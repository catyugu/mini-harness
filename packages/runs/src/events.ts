import type { InputSource } from '@mini-harness/input/message';
import type { RunInfo } from './shared/run-state.ts';
import type { TaskHandle } from '@mini-harness/tasks/api';
import {
  commitActivity,
  updateRecords,
  updateTools,
  type LiveRecord,
  type RunEvent,
  type StreamEvent,
  type ToolProgress,
} from './shared/stream.ts';

export class ActiveRun {
  private events: RunEvent[] = [];
  private bytes = 0;
  private listeners = new Map<(event: RunEvent) => void, () => void>();
  private tools: ToolProgress[] = [];
  private partial = '';
  private records: LiveRecord[] = [];

  sequence = 0;
  inputEntryId: string | null = null;
  answerEntryId?: string;
  source?: InputSource;
  writeError?: Error;

  constructor(
    private readonly sessionId: string,
    readonly handle: TaskHandle<void>,
    readonly pending: ReadonlySet<string>,
    readonly accepted?: (info: RunInfo) => void,
  ) {}

  activity() {
    return { partial: this.partial, tools: this.tools, records: this.records };
  }

  publish(event: StreamEvent) {
    if (event.type === 'record-update') {
      if (event.operation === 'set') event = { ...event, record: { ...event.record, runId: this.handle.id } };
      this.records = updateRecords(this.records, event);
    }
    if (event.type === 'branch') {
      const { partial, tools, records } = commitActivity(this.activity(), event.entries);
      this.partial = partial;
      if (tools !== this.tools) this.tools = [...tools];
      if (records !== this.records) this.records = [...records];
    }
    if (event.type === 'assistant-start') this.partial = '';
    if (event.type === 'delta') this.partial += event.text;
    if (event.type === 'tool' || event.type === 'tool-output') this.tools = updateTools(this.tools, event);
    const item: RunEvent = {
      ...event,
      runId: this.handle.id,
      runSessionId: this.sessionId,
      sequence: ++this.sequence,
    };
    this.events.push(item);
    this.bytes += JSON.stringify(item).length;
    while (this.events.length > 2048 || (this.bytes > 1024 * 1024 && this.events.length > 1))
      this.bytes -= JSON.stringify(this.events.shift()).length;
    for (const listener of this.listeners.keys()) {
      try {
        listener(structuredClone(item));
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
    const pending = this.events.filter((event) => event.sequence > after);
    if (after < (this.events[0]?.sequence ?? this.sequence + 1) - 1 || pending.some(revisesBranch))
      snapshot();
    else for (const event of pending) emit(structuredClone(event));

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
