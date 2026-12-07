import type { InputSource } from '@mini-harness/input/message';
import { freezeJson } from '@mini-harness/platform/json';
import type { TaskHandle } from '@mini-harness/tasks/api';
import {
  applyActivity,
  type RunActivity,
  type RunEvent,
  type RunInfo,
  type StreamEvent,
} from './shared/stream.ts';

export class ActiveRun {
  private events: { event: RunEvent; bytes: number }[] = [];
  private bytes = 0;
  private listeners = new Map<(event: RunEvent) => void, () => void>();
  private live: RunActivity = { partial: '', records: Object.freeze([]) };

  sequence = 0;
  inputEntryId: string | null = null;
  answerEntryId?: string;
  source?: InputSource;
  writeError?: Error;

  constructor(
    readonly handle: TaskHandle<void>,
    readonly pending: ReadonlySet<string> | undefined,
    readonly ownerId: string | null,
    private accepted?: (info: RunInfo) => void,
    readonly admittedAt = handle.snapshot().createdAt,
  ) {}

  takeRevisionReceipt() {
    const accepted = this.accepted;
    this.accepted = undefined;
    return accepted;
  }

  activity() {
    return this.live;
  }

  publish(event: StreamEvent) {
    let item: RunEvent = { ...event, sequence: this.sequence + 1 };
    const json = JSON.stringify(item);
    if (event.type === 'record-update' && event.operation === 'set') item = JSON.parse(json) as RunEvent;
    const bytes = Buffer.byteLength(json);
    freezeJson(item);
    const activity = applyActivity(this.live, item);
    freezeJson(activity);
    Object.assign(this.live, activity);
    this.sequence = item.sequence;
    this.events.push({ event: item, bytes });
    this.bytes += bytes;
    while (this.events.length > 2048 || (this.bytes > 1024 * 1024 && this.events.length > 1))
      this.bytes -= this.events.shift()!.bytes;
    for (const listener of this.listeners.keys()) {
      try {
        listener(item);
      } catch {
        this.listeners.delete(listener);
      }
    }
  }

  resetReplay() {
    this.sequence++;
    this.events = [];
    this.bytes = 0;
    this.close();
  }

  watch(after: number, emit: (event: RunEvent) => void, snapshot: () => void, end = () => {}) {
    const revisesBranch = (event: RunEvent) => event.type === 'branch' && event.forked;
    const pending = this.events.flatMap(({ event }) => (event.sequence > after ? [event] : []));
    if (after < (this.events[0]?.event.sequence ?? this.sequence + 1) - 1 || pending.some(revisesBranch))
      snapshot();
    else for (const event of pending) emit(event);

    const listener = (event: RunEvent) => (revisesBranch(event) ? snapshot() : emit(event));
    this.listeners.set(listener, end);
    return () => this.listeners.delete(listener);
  }

  close() {
    const remaining = [...this.listeners.values()];
    this.listeners.clear();
    for (const end of remaining) end();
  }
}
