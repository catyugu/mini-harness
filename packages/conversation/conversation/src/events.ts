import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import { randomUUID } from 'node:crypto';
import { freezeJson } from '@mini-harness/platform/json';
import type { TaskHandle } from '@mini-harness/tasks/api';
import { applyActivity, type RunActivity, type SessionEvent, type StreamEvent } from './shared/stream.ts';

/** Replay belongs to the Session, including idle intervals and successive Runs. */
export class SessionReplay {
  readonly epoch = randomUUID();
  sequence = 0;
  private events: { event: SessionEvent; bytes: number }[] = [];
  private bytes = 0;
  private listeners = new Map<(event: SessionEvent) => void, () => void>();

  publish(event: StreamEvent) {
    const item = { ...event, epoch: this.epoch, sequence: ++this.sequence } as SessionEvent;
    freezeJson(item);
    const bytes = Buffer.byteLength(JSON.stringify(item));
    this.events.push({ event: item, bytes });
    this.bytes += bytes;
    while (this.events.length > 2048 || (this.bytes > 1024 * 1024 && this.events.length > 1))
      this.bytes -= this.events.shift()!.bytes;
    for (const listener of this.listeners.keys()) {
      try {
        listener(item);
      } catch {
        this.listeners.get(listener)?.();
        this.listeners.delete(listener);
      }
    }
  }

  watch(
    after: number,
    epoch: string | undefined,
    emit: (event: SessionEvent) => void,
    snapshot: () => SessionEvent,
    end: () => void,
  ) {
    if (
      epoch !== this.epoch ||
      after > this.sequence ||
      after < (this.events[0]?.event.sequence ?? this.sequence + 1) - 1
    )
      emit(snapshot());
    else for (const { event } of this.events) if (event.sequence > after) emit(event);
    this.listeners.set(emit, end);
    return () => this.listeners.delete(emit);
  }

  get watched() {
    return this.listeners.size > 0;
  }

  close() {
    const listeners = [...this.listeners.values()];
    this.listeners.clear();
    for (const end of listeners) end();
  }
}

export class ActiveRun {
  private live: RunActivity = { partial: '', records: Object.freeze([]) };
  writeError?: Error;

  constructor(
    readonly handle: TaskHandle<void>,
    readonly log: SessionLogReader,
    readonly pending: ReadonlySet<string>,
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
