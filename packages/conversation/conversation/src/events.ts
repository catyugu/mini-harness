import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import { randomUUID } from 'node:crypto';
import { freezeJson } from '@mini-harness/platform/json';
import type { TaskHandle } from '@mini-harness/tasks/api';
import { applyActivity, type RunActivity, type SessionEvent, type StreamEvent } from './shared/stream.ts';

interface ReplayListener {
  emit(event: SessionEvent): void;
  end(): void;
}

/** Replay belongs to the Session, including idle intervals and successive Runs. */
export class SessionReplay {
  readonly epoch = randomUUID();
  sequence = 0;
  private events: { event: SessionEvent; bytes: number }[] = [];
  private bytes = 0;
  private readonly listeners = new Map<(event: SessionEvent) => void, ReplayListener>();
  private readonly pending: { event: SessionEvent; listeners: ReplayListener[] }[] = [];
  private draining = false;

  publish(event: StreamEvent) {
    const item = { ...event, epoch: this.epoch, sequence: ++this.sequence } as SessionEvent;
    freezeJson(item);
    const bytes = Buffer.byteLength(JSON.stringify(item));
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
  private live: RunActivity = { partial: '', records: Object.freeze([]) };
  writeError?: Error;

  constructor(
    readonly handle: TaskHandle<void>,
    readonly log: SessionLogReader,
    readonly pending: { inputs: ReadonlySet<string>; events: ReadonlySet<string> },
    private readonly emit: (event: StreamEvent) => void,
  ) {}

  activity() {
    return this.live;
  }

  publish(event: StreamEvent) {
    const value =
      event.type === 'record-update' && event.operation === 'set' ? structuredClone(event) : event;
    const activity = applyActivity(this.live, value);
    freezeJson(activity);
    this.live = activity;
    this.emit(value);
  }
}
