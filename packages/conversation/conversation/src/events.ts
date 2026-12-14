import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import { randomUUID } from 'node:crypto';
import { freezeJson } from '@mini-harness/platform/json';
import { Context, Service } from '@mini-harness/cordis';
import { entryFiber } from '@mini-harness/cordis-loader';
import { entryAddress } from '@mini-harness/scopes';
import { validateRecordPresentation } from '@mini-harness/sessions/projection';
import type { LiveRecord, RecordOwner, RecordPublisher } from '@mini-harness/sessions/display-record';
import { Check } from 'typebox/value';
import { LiveRecordSchema } from './shared/wire.ts';
import type { TaskHandle } from '@mini-harness/tasks';
import { applyActivity, type SessionActivity, type SessionEvent, type StreamEvent } from './shared/stream.ts';

type RecordUpdate = Extract<StreamEvent, { type: 'record-update' }>;

export function recordOwner(context: Context): RecordOwner {
  const entry = entryFiber(context);
  if (!entry) {
    const id = 'fiber-' + context.fiber.uid;
    return { pluginId: id, instanceId: id };
  }
  const { id, scope } = entryAddress(entry);
  return { pluginId: id, instanceId: scope ? scope + '/' + id : id };
}

export function ownedRecord(
  owner: RecordOwner,
  draft: Omit<LiveRecord, 'type' | 'plugin' | 'instanceId' | 'streams'>,
): LiveRecord {
  const { id, kind, title, content, activity } = draft;
  const record = JSON.parse(
    JSON.stringify({
      type: 'record',
      id,
      kind,
      title,
      content,
      activity,
      plugin: owner.pluginId,
      instanceId: owner.instanceId,
    }),
  ) as LiveRecord;
  if (!Check(LiveRecordSchema, record)) throw new Error('Invalid display record');
  validateRecordPresentation({}, { ...record, owner });
  return record;
}

/** One task owns publication rights, including the activation behind each visible record. */
export function recordPublisher(
  ctx: Context,
  emit: (event: RecordUpdate) => void,
  read: () => readonly LiveRecord[],
  active: () => boolean,
) {
  const publishers = new Map<AbortSignal, RecordPublisher>();
  const claims = new Map<string, AbortSignal>();
  const visible = (id: string) => read().some((record) => record.id === id);
  return Service.track({
    publisher(): RecordPublisher {
      const lifetime = Service.callerSignal(this);
      lifetime.throwIfAborted();
      const existing = publishers.get(lifetime);
      if (existing) return existing;
      const owner = Object.freeze(recordOwner(Service.caller(this)));
      const check = (id?: string) => {
        lifetime.throwIfAborted();
        if (!active()) throw new Error('Session task has settled');
        if (id !== undefined && claims.has(id) && claims.get(id) !== lifetime)
          throw new Error('Record identity belongs to another producer: ' + id);
      };
      const remove = (id: string) => {
        if (!active() || !visible(id)) return;
        if (claims.get(id) !== lifetime) {
          if (lifetime.aborted) return;
          throw new Error('Record identity belongs to another producer: ' + id);
        }
        claims.delete(id);
        emit({ type: 'record-update', operation: 'remove', id });
      };
      const publisher: RecordPublisher = {
        owner,
        set(draft) {
          const record = ownedRecord(owner, draft);
          check(record.id);
          if (claims.has(record.id) && !visible(record.id))
            throw new Error('Record has already settled: ' + record.id);
          emit({ type: 'record-update', operation: 'set', record });
          claims.set(record.id, lifetime);
        },
        append(id, channel, text) {
          check(id);
          if (
            claims.get(id) !== lifetime ||
            !visible(id) ||
            typeof channel !== 'string' ||
            typeof text !== 'string'
          )
            throw new Error('Invalid record append: ' + id);
          emit({ type: 'record-update', operation: 'append', id, channel, text });
        },
        remove,
        present(event, display) {
          const value = JSON.parse(JSON.stringify({ ...display, owner }));
          validateRecordPresentation(event, value);
          check(value.id);
          return value;
        },
      };
      const cleanup = () => {
        for (const [id, claimed] of claims) if (claimed === lifetime) remove(id);
        publishers.delete(lifetime);
      };
      lifetime.addEventListener('abort', cleanup, { once: true });
      ctx.effect(() => () => lifetime.removeEventListener('abort', cleanup));
      publishers.set(lifetime, publisher);
      return publisher;
    },
  });
}

export function taskRecords(scope: Context, contributor: Context): RecordPublisher {
  return contributor
    .isolate('harnessTaskRecords', scope[Context.isolate].harnessTaskRecords)
    .get('harnessTaskRecords')!
    .publisher();
}

interface ReplayListener {
  emit(event: SessionEvent): void;
  end(): void;
}

/** Replay belongs to the Session, including idle intervals and successive Runs. */
export class SessionReplay {
  readonly epoch = randomUUID();
  sequence = 0;
  private live: SessionActivity = { partial: '', records: Object.freeze([]) };

  activity() {
    return this.live;
  }
  private events: { event: SessionEvent; bytes: number }[] = [];
  private bytes = 0;
  private readonly listeners = new Map<(event: SessionEvent) => void, ReplayListener>();
  private readonly pending: { event: SessionEvent; listeners: ReplayListener[] }[] = [];
  private draining = false;

  publish(event: StreamEvent) {
    const value =
      event.type === 'record-update' && event.operation === 'set' ? structuredClone(event) : event;
    const activity = applyActivity(this.live, value);
    const item = { ...value, epoch: this.epoch, sequence: this.sequence + 1 } as SessionEvent;
    const bytes = Buffer.byteLength(JSON.stringify(item));
    freezeJson(activity);
    freezeJson(item);
    this.live = activity;
    this.sequence = item.sequence;
    this.events.push({ event: item, bytes });
    this.bytes += bytes;
    while (this.events.length > 2048 || this.bytes > 1024 * 1024) this.bytes -= this.events.shift()!.bytes;
    this.pending.push({ event: item, listeners: [...this.listeners.values()] });
    this.drain();
  }

  private drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.pending.length) {
        const { event, listeners } = this.pending.shift()!;
        for (const listener of listeners) {
          if (this.listeners.get(listener.emit) !== listener) continue;
          try {
            listener.emit(event);
          } catch {
            if (this.listeners.get(listener.emit) === listener) this.listeners.delete(listener.emit);
            listener.end();
          }
        }
      }
    } finally {
      this.draining = false;
    }
  }

  watch(
    after: number,
    epoch: string | undefined,
    emit: (event: SessionEvent) => void,
    snapshot: () => SessionEvent,
    end: () => void,
  ) {
    let initial: SessionEvent[];
    if (
      epoch !== this.epoch ||
      after > this.sequence ||
      after < (this.events[0]?.event.sequence ?? this.sequence + 1) - 1
    )
      initial = [snapshot()];
    else initial = this.events.filter(({ event }) => event.sequence > after).map(({ event }) => event);
    const listener = { emit, end };
    this.listeners.set(emit, listener);
    const draining = this.draining;
    this.draining = true;
    try {
      for (const event of initial) {
        if (this.listeners.get(emit) !== listener) break;
        emit(event);
      }
    } catch (error) {
      if (this.listeners.get(emit) === listener) this.listeners.delete(emit);
      throw error;
    } finally {
      this.draining = draining;
      this.drain();
    }
    return () => {
      if (this.listeners.get(emit) === listener) this.listeners.delete(emit);
    };
  }

  get watched() {
    return this.listeners.size > 0;
  }

  close() {
    const listeners = [...this.listeners.values()];
    this.listeners.clear();
    for (const { end } of listeners) end();
  }
}

export class ActiveRun {
  writeError?: Error;

  constructor(
    readonly handle: TaskHandle<void>,
    readonly log: SessionLogReader,
    readonly pending: { inputs: ReadonlySet<string>; events: ReadonlySet<string> },
  ) {}
}
