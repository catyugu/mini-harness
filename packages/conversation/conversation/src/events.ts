import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import { randomUUID } from 'node:crypto';
import { freezeJson } from '@mini-harness/platform/json';
import type { Context } from '@mini-harness/cordis';
import { entryFiber } from '@mini-harness/cordis-loader';
import { entryAddress } from '@mini-harness/scopes';
import { validateRecordPresentation } from '@mini-harness/sessions/projection';
import type { LiveRecord, RecordOwner, RecordPublisher } from '@mini-harness/sessions/display-record';
import { Check } from 'typebox/value';
import { LiveRecordSchema } from './shared/wire.ts';
import type { TaskHandle } from '@mini-harness/tasks';
import { applyActivity, type SessionActivity, type SessionEvent, type StreamEvent } from './shared/stream.ts';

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

interface ReplayListener {
  emit(event: SessionEvent): void;
  end(): void;
}

/** Replay belongs to the Session, including idle intervals and successive Runs. */
export class SessionReplay {
  readonly epoch = randomUUID();
  sequence = 0;
  private live: SessionActivity = { partial: '', records: Object.freeze([]) };
  private readonly claims = new Map<AbortSignal, Set<string>>();

  activity() {
    return this.live;
  }
  private events: { event: SessionEvent; bytes: number }[] = [];
  private bytes = 0;
  private readonly listeners = new Map<(event: SessionEvent) => void, ReplayListener>();
  private readonly pending: { event: SessionEvent; listeners: ReplayListener[] }[] = [];
  private draining = false;

  /** Publication rights are scoped to the current task and the caller's activation. */
  records(
    owner: RecordOwner,
    lifetime: AbortSignal,
    task: TaskHandle,
    active: () => boolean,
  ): RecordPublisher {
    lifetime.throwIfAborted();
    const replay = this;
    let ids = this.claims.get(lifetime);
    if (!ids) {
      const claimed = new Set<string>();
      ids = claimed;
      this.claims.set(lifetime, claimed);
      const cleanup = () => {
        if (!active()) return;
        for (const { id } of this.live.records)
          if (claimed.has(id)) this.publish({ type: 'record-update', operation: 'remove', id });
        this.claims.delete(lifetime);
      };
      lifetime.addEventListener('abort', cleanup, { once: true });
      const detach = () => lifetime.removeEventListener('abort', cleanup);
      void task.result.then(detach, detach);
    }
    const claimed = ids;
    const visible = (id: string) => this.live.records.some((record) => record.id === id);
    const check = (id?: string) => {
      lifetime.throwIfAborted();
      if (!active()) throw new Error('Session task has settled');
      if (id !== undefined && !claimed.has(id) && [...this.claims.values()].some((ids) => ids.has(id)))
        throw new Error('Record identity belongs to another producer: ' + id);
    };
    return {
      owner: Object.freeze(owner),
      get live() {
        check();
        return replay.live.records.filter(({ id }) => claimed.has(id));
      },
      set: (draft) => {
        const record = ownedRecord(owner, draft);
        check(record.id);
        if (claimed.has(record.id) && !visible(record.id))
          throw new Error('Record has already settled: ' + record.id);
        claimed.add(record.id);
        this.publish({ type: 'record-update', operation: 'set', record });
      },
      append: (id, channel, text) => {
        check();
        if (!claimed.has(id) || !visible(id) || typeof channel !== 'string' || typeof text !== 'string')
          throw new Error('Invalid record append: ' + id);
        this.publish({ type: 'record-update', operation: 'append', id, channel, text });
      },
      remove: (id) => {
        if (!active() || lifetime.aborted || !visible(id)) return;
        if (!claimed.delete(id)) throw new Error('Record identity belongs to another producer: ' + id);
        this.publish({ type: 'record-update', operation: 'remove', id });
      },
      present: (event, { id, kind, title, content, source }) => {
        const value = JSON.parse(JSON.stringify({ id, kind, title, content, source, owner }));
        validateRecordPresentation(event, value);
        check(value.id);
        return value;
      },
    };
  }

  publish(event: StreamEvent) {
    const activity = applyActivity(this.live, event);
    const item = { ...event, epoch: this.epoch, sequence: this.sequence + 1 } as SessionEvent;
    const bytes = Buffer.byteLength(JSON.stringify(item));
    freezeJson(activity);
    freezeJson(item);
    this.live = activity;
    this.sequence = item.sequence;
    if ('summary' in event && !event.summary.task) this.claims.clear();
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
