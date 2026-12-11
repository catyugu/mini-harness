import {
  isRunning,
  type InputMessage,
  type LiveRecord,
  type RunHistoryEntry,
} from '@mini-harness/conversation/stream';
import type { MessageContent, ViewMessage } from '@mini-harness/conversation/message';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { RecordViewMetadata } from '../history-api.tsx';
import type { SessionState } from '../session-data/api.ts';

export const textOf = (content: MessageContent = []) =>
  content
    .filter((part) => part.type === 'text')
    .map(({ text }) => text)
    .join('\n');

export function hasContent(entry: RunHistoryEntry | InputMessage) {
  if (entry.type !== 'message') return true;
  if (entry.role === 'user') return Boolean(entry.text || entry.attachments.length);
  return entry.content.some((part) => part.type === 'text' && Boolean(part.text));
}

export type TurnPart = { type: 'text'; id: string; text: string } | { type: 'partial' } | LiveRecord;
type AssistantMessage = Extract<ViewMessage, { role: 'assistant' }>;
interface Turn {
  type: 'turn';
  id: string;
  runId: string | undefined;
  completed: boolean;
  execution: TurnPart[];
  reply: TurnPart[];
  messages?: [AssistantMessage, ...AssistantMessage[]];
}
export type HistoryRow = Exclude<RunHistoryEntry, { role: 'assistant' }> | InputMessage | Turn;

function clone(turn: Turn | undefined): Turn | undefined {
  return (
    turn && {
      ...turn,
      execution: [...turn.execution],
      reply: [...turn.reply],
      ...(turn.messages ? { messages: [...turn.messages] } : {}),
    }
  );
}
function appendRecord(turn: Turn, record: LiveRecord) {
  turn.execution.push(...turn.reply, record);
  turn.reply = [];
}

type RecordEntry = { key?: string; metadata?: RecordViewMetadata };
export function recordView(record: LiveRecord, views: readonly RecordEntry[]) {
  return (
    views.find((view) => view.key === record.plugin + ':' + record.kind) ??
    views.find((view) => view.key === record.plugin + ':*')
  );
}
export function recordCommand(record: LiveRecord, view: RecordEntry | undefined) {
  try {
    return view?.metadata?.command?.(record);
  } catch (error) {
    console.error('Command record projection failed', error);
  }
}

/** Immutable completed groups survive streaming updates; only the open tail is assembled again. */
export function createTimeline(
  session: Observable<Readonly<SessionState> | undefined>,
  renderers: Observable<readonly RecordEntry[]>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  let rows: readonly HistoryRow[] = [];
  let prefix: HistoryRow[] = [];
  let turn: Turn | undefined;
  let boundary: string | undefined;
  let processed = 0;
  let last: RunHistoryEntry | undefined;
  let previous: Readonly<SessionState>['data'];
  let definitions: readonly RecordEntry[] = [];
  const { notify, subscribe } = createNotifier(signal);
  function update() {
    const data = session.getSnapshot()?.data;
    const views = renderers.getSnapshot();
    const placementChanged = views !== definitions;
    definitions = views;
    if (
      !placementChanged &&
      data?.timeline === previous?.timeline &&
      data?.records === previous?.records &&
      Boolean(data?.partial) === Boolean(previous?.partial) &&
      data?.run?.id === previous?.run?.id &&
      data?.run?.state === previous?.run?.state
    )
      return;
    const entries = data?.timeline ?? [];
    let count = entries.length;
    while (entries[count - 1]?.type === 'input') count--;
    if (placementChanged || count < processed || (processed && entries[processed - 1] !== last)) {
      prefix = [];
      turn = undefined;
      boundary = undefined;
      processed = 0;
    } else turn = clone(turn);
    const completed = (value: Turn) =>
      !value.reply.some((part) => part.type === 'partial') &&
      (value.runId !== data?.run?.id || !isRunning(data?.run));
    function finish(target: HistoryRow[]) {
      if (turn && (turn.execution.length || turn.reply.length)) {
        turn.completed = completed(turn);
        target.push(turn);
      }
      turn = undefined;
    }
    function response(target: HistoryRow[], runId?: string): Turn {
      if (turn?.runId !== runId) finish(target);
      return (turn ??= {
        type: 'turn',
        id: JSON.stringify([boundary, runId]),
        runId,
        completed: false,
        execution: [],
        reply: [],
      });
    }
    function grouped(record: LiveRecord) {
      const view = recordView(record, views);
      return view?.metadata?.placement !== 'standalone';
    }
    for (; processed < count; processed++) {
      const entry = entries[processed]!;
      if (entry.type === 'record' && entry.runId && grouped(entry)) {
        appendRecord(response(prefix, entry.runId), entry);
      } else if (entry.type !== 'message' || entry.role === 'user') {
        finish(prefix);
        boundary = entry.id;
        if (hasContent(entry)) prefix.push(entry);
      } else {
        const current = response(prefix, entry.runId);
        if (current.messages) current.messages.push(entry);
        else current.messages = [entry];
        let adjacent = true;
        for (const [index, block] of entry.content.entries()) {
          if (block.type === 'text' && block.text) {
            const previous = current.reply.at(-1);
            if (adjacent && previous?.type === 'text')
              current.reply[current.reply.length - 1] = {
                ...previous,
                text: previous.text + (index === 0 ? '\n\n' : '') + block.text,
              };
            else current.reply.push({ type: 'text', id: entry.id + ':' + index, text: block.text });
            adjacent = true;
          } else adjacent = false;
        }
      }
    }
    const committed = entries[count - 1];
    last = committed?.type === 'input' ? undefined : committed;
    const active = turn;
    turn = clone(active);
    const tail: HistoryRow[] = [];
    for (const record of data?.records ?? []) {
      if (grouped(record)) appendRecord(response(tail, data?.run?.id), record);
      else {
        finish(tail);
        tail.push(record);
      }
    }
    if (data?.partial) response(tail, data.run?.id).reply.push({ type: 'partial' });
    finish(tail);
    turn = active;
    prefix = prefix.map((row) => {
      if (row.type !== 'turn' || row.completed === completed(row)) return row;
      return { ...row, completed: completed(row) };
    });
    function foldCommands<T extends HistoryRow | TurnPart>(entries: T[]): T[] {
      const positions = new Map<string, number>();
      const folded: T[] = [];
      let changed = false;
      for (const entry of entries) {
        const command = entry.type === 'record' ? recordCommand(entry, recordView(entry, views)) : undefined;
        const identity =
          command && entry.type === 'record'
            ? JSON.stringify([entry.plugin, entry.instanceId, command.id])
            : undefined;
        const index = identity === undefined ? undefined : positions.get(identity);
        if (index !== undefined) {
          folded[index] = entry;
          changed = true;
        } else {
          if (identity !== undefined) positions.set(identity, folded.length);
          folded.push(entry);
        }
      }
      return changed ? folded : entries;
    }
    rows = foldCommands([
      ...prefix,
      ...tail,
      ...entries.slice(count).filter((entry) => entry.type === 'input'),
    ]).map((row) => {
      if (row.type !== 'turn') return row;
      const execution = foldCommands(row.execution),
        reply = foldCommands(row.reply);
      return execution === row.execution && reply === row.reply ? row : { ...row, execution, reply };
    });
    previous = data;
    notify();
  }
  update();
  const stopSession = session.subscribe(update);
  const stopRenderers = renderers.subscribe(update);
  signal.addEventListener(
    'abort',
    () => {
      stopSession();
      stopRenderers();
    },
    { once: true },
  );
  return {
    getSnapshot: () => rows,
    subscribe,
  };
}
