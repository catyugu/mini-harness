import type { NativeToolMessage } from '@mini-harness/llm/api';
import type { HistoryEntry } from './message.ts';
import type { TaskState } from '@mini-harness/tasks/api';
import type { MessageOrigin } from '@mini-harness/input/message';
import type { RecordPublisher, SessionDisplayRecord } from '@mini-harness/sessions/display-record';
import type { ModelChoice, ResolvedModelOptions, ThinkingLevel } from '@mini-harness/llm/vocabulary';

export interface RunInfo {
  inputEntryId: string | null;
  answerEntryId?: string;
  sequence: number;
  id: string;
  sessionId: string;
  state: TaskState;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
}

export interface RunTermination {
  type: 'termination';
  id: string;
  state: 'failed' | 'cancelled' | 'interrupted';
  createdAt: string;
  finishedAt?: string;
  error?: string;
}

export type RunSummary = Pick<RunInfo, 'id' | 'state' | 'createdAt' | 'finishedAt' | 'error'>;

export const isRunning = (run?: Pick<RunInfo, 'state'>) =>
  run?.state === 'queued' || run?.state === 'running' || run?.state === 'waiting';

export type RunHistoryEntry = HistoryEntry | RunTermination;

export const messageModes = ['steer', 'interrupt', 'queue'] as const;
export type MessageMode = (typeof messageModes)[number];
export const defaultMessageMode: MessageMode = 'interrupt';

export interface QueueEntry {
  id: string;
  mode: MessageMode;
  summary: string;
  state: 'pending' | 'failed';
  origin: MessageOrigin;
  reason?: string;
}

export interface RunHistory {
  model?: ModelChoice;
  thinkingLevel?: ThinkingLevel;
  leafId: string | null;
  timeline: RunHistoryEntry[];
}

export interface RunActivity {
  partial: string;
  tools: readonly Readonly<ToolProgress>[];
  records: readonly Readonly<LiveRecord>[];
}

export interface RunProjection extends RunHistory, RunActivity {
  run?: RunInfo;
}

export type StreamEvent =
  | RunStreamEvent
  | { type: 'run'; run: RunInfo }
  | BranchCommit
  | (RunProjection & { type: 'snapshot'; run: RunInfo });

interface BranchCommit {
  type: 'branch';
  leafId: string;
  entries: HistoryEntry[];
  selection?: ResolvedModelOptions;
  forked: boolean;
}

export interface ToolProgress {
  type: 'tool';
  id: string;
  name: string;
  arguments?: unknown;
  content?: NativeToolMessage['content'];
  streams?: Readonly<Record<string, string>>;
}

interface ToolOutput {
  type: 'tool-output';
  id: string;
  channel: string;
  text: string;
}

export type RunEvent = StreamEvent & { sequence: number };

export type RunStreamEvent =
  | RecordUpdate
  | { type: 'assistant-start' }
  | { type: 'delta'; text: string }
  | ToolProgress
  | ToolOutput;

/** Runtime-only record channels are never part of the durable history projection. */
export type LiveRecord = SessionDisplayRecord & { streams?: Readonly<Record<string, string>> };

/** Volatile presentation updates. Only the producer interprets its data and channel names. */
type RecordUpdate =
  | { type: 'record-update'; operation: 'set'; record: LiveRecord }
  | { type: 'record-update'; operation: 'append'; id: string; channel: string; text: string }
  | { type: 'record-update'; operation: 'remove'; id: string };

/** Shared by the live snapshot owner and its browser replica. Upserts preserve record order. */
function updateRecords(records: readonly LiveRecord[], event: RecordUpdate): LiveRecord[] {
  const id = event.operation === 'set' ? event.record.id : event.id;
  const index = records.findIndex((record) => record.id === id);
  if (event.operation === 'remove') return records.filter((record) => record.id !== id);
  const next = [...records];
  if (event.operation === 'set') {
    next.splice(index < 0 ? next.length : index, index < 0 ? 0 : 1, event.record);
  } else {
    if (index < 0) throw new Error('Record has not been opened: ' + id);
    const record = next[index];
    const streams = record.streams ?? {};
    next[index] = {
      ...record,
      streams: {
        ...streams,
        [event.channel]: (
          (Object.hasOwn(streams, event.channel) ? streams[event.channel] : '') + event.text
        ).slice(-1048576),
      },
    };
  }
  return next;
}

/** The owner and browser replica reduce the same tool events. Output snapshots retain a bounded tail. */
function updateTools(tools: readonly ToolProgress[], event: ToolProgress | ToolOutput): ToolProgress[] {
  const index = tools.findIndex(({ id }) => id === event.id);
  const next = [...tools];
  if (event.type === 'tool') {
    const streams = tools[index]?.streams;
    next.splice(index < 0 ? next.length : index, index < 0 ? 0 : 1, { ...event, streams });
  } else {
    if (index < 0) throw new Error('Tool has not been started: ' + event.id);
    const tool = tools[index];
    const streams = tool.streams ?? {};
    const previous = Object.hasOwn(streams, event.channel) ? streams[event.channel] : '';
    next[index] = {
      ...tool,
      streams: { ...streams, [event.channel]: (previous + event.text).slice(-1048576) },
    };
  }
  return next;
}

function commitActivity(activity: RunActivity, entries: readonly HistoryEntry[]): RunActivity {
  let { partial, tools, records } = activity;
  for (const entry of entries) {
    if (entry.type === 'record') records = records.filter(({ id }) => id !== entry.id);
    else if (entry.role === 'assistant') partial = '';
    else if (entry.role === 'toolResult') tools = tools.filter(({ id }) => id !== entry.toolCallId);
  }
  return { partial, tools, records };
}

export function applyActivity(activity: RunActivity, event: StreamEvent): Partial<RunActivity> {
  switch (event.type) {
    case 'assistant-start':
      return { partial: '' };
    case 'delta':
      return { partial: activity.partial + event.text };
    case 'tool':
    case 'tool-output':
      return { tools: updateTools(activity.tools, event) };
    case 'record-update':
      return { records: updateRecords(activity.records, event) };
    case 'branch':
      return commitActivity(activity, event.entries);
    default:
      return {};
  }
}

/** Bind a live record producer to a conversation replay. */
export function recordPublisher(emit: (event: RecordUpdate) => void): RecordPublisher {
  return {
    set: (record) => emit({ type: 'record-update', operation: 'set', record }),
    append: (id, channel, text) => emit({ type: 'record-update', operation: 'append', id, channel, text }),
    remove: (id) => emit({ type: 'record-update', operation: 'remove', id }),
  };
}
