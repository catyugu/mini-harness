import { isRunning, type InputMessage, type LiveRecord, type RunHistoryEntry } from '../../shared/stream.ts';
import type { MessageContent, ViewMessage } from '../../shared/message.ts';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime';
import type { RecordPlacement } from '../client.ts';
import type { SessionState } from '../client.ts';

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
/** Delivery is determined by committed messages, not record placement. */
export function finalAnswerText(messages: readonly AssistantMessage[]) {
  const last = messages.at(-1);
  if (!last || last.content.some((part) => part.type === 'toolCall')) return '';
  return textParts(last)
    .map(({ text }) => text)
    .join('\n\n');
}

function textParts(entry: AssistantMessage) {
  const parts: Extract<TurnPart, { type: 'text' }>[] = [];
  let adjacent = false;
  for (const [index, block] of entry.content.entries()) {
    if (block.type !== 'text' || !block.text) {
      adjacent = false;
      continue;
    }
    const previous = parts.at(-1);
    if (adjacent && previous) previous.text += block.text;
    else parts.push({ type: 'text', id: entry.id + ':' + index, text: block.text });
    adjacent = true;
  }
  return parts;
}

interface Turn {
  type: 'turn';
  id: string;
  runId: string | undefined;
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
    }
  );
}
function appendMessage(
  messages: NonNullable<Turn['messages']>,
  entry: AssistantMessage,
): NonNullable<Turn['messages']> {
  return [...messages, entry];
}
function appendRecord(turn: Turn, record: LiveRecord) {
  turn.execution.push(...turn.reply, record);
  turn.reply = [];
}

/** Immutable completed groups survive streaming updates; only the open tail is assembled again. */
export function createTimeline(
  session: Observable<Readonly<SessionState> | undefined>,
  renderers: Observable<readonly { key: string; metadata?: RecordPlacement }[]>,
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
  let definitions: readonly { key: string; metadata?: RecordPlacement }[] = [];
  const { notify, subscribe } = createNotifier(signal);
  function read() {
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
      return rows;
    const entries = data?.timeline ?? [];
    let count = entries.length;
    while (entries[count - 1]?.type === 'input') count--;
    if (placementChanged || count < processed || (processed && entries[processed - 1] !== last)) {
      prefix = [];
      turn = undefined;
      boundary = undefined;
      processed = 0;
    } else turn = clone(turn);
    function finish(target: HistoryRow[]) {
      if (turn && (turn.execution.length || turn.reply.length)) target.push(turn);
      turn = undefined;
    }
    function response(target: HistoryRow[], runId?: string): Turn {
      if (turn?.runId !== runId) finish(target);
      return (turn ??= {
        type: 'turn',
        id: JSON.stringify([boundary, runId]),
        runId,
        execution: [],
        reply: [],
      });
    }
    function grouped(record: LiveRecord) {
      const view =
        views.find((view) => view.key === record.plugin + ':' + record.kind) ??
        views.find((view) => view.key === record.plugin + ':*');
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
        current.messages = current.messages ? appendMessage(current.messages, entry) : [entry];
        const parts = textParts(entry);
        const first = parts[0];
        const previous = current.reply.at(-1);
        if (first && first.id === entry.id + ':0' && previous?.type === 'text') {
          current.reply[current.reply.length - 1] = {
            ...previous,
            text: previous.text + '\n\n' + first.text,
          };
          current.reply.push(...parts.slice(1));
        } else current.reply.push(...parts);
        if (entry.content.some((part) => part.type === 'toolCall')) {
          current.execution.push(...current.reply);
          current.reply = [];
        }
      }
    }
    const committed = entries[count - 1];
    last = committed?.type === 'input' ? undefined : committed;
    const active = turn;
    turn = clone(active);
    const tail: HistoryRow[] = [];
    for (const record of data?.records ?? []) {
      if (isRunning(data?.run) && grouped(record)) appendRecord(response(tail, data?.run?.id), record);
      else {
        finish(tail);
        tail.push(record);
      }
    }
    if (data?.partial) response(tail, data.run?.id).reply.push({ type: 'partial' });
    finish(tail);
    turn = active;
    rows = [...prefix, ...tail, ...entries.slice(count).filter((entry) => entry.type === 'input')];
    previous = data;
    return rows;
  }
  let published = read();
  function update() {
    const next = read();
    if (published === next) return;
    published = next;
    notify();
  }
  let readers = 0;
  let stopSession: (() => void) | undefined;
  let stopRenderers: (() => void) | undefined;
  function stop() {
    stopSession?.();
    stopRenderers?.();
    stopSession = stopRenderers = undefined;
  }
  signal.addEventListener('abort', stop, { once: true });
  return {
    getSnapshot: read,
    subscribe(listener: () => void) {
      signal.throwIfAborted();
      const unsubscribe = subscribe(listener);
      if (readers++ === 0) {
        stopSession = session.subscribe(update);
        stopRenderers = renderers.subscribe(update);
        update();
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        unsubscribe();
        if (--readers === 0) stop();
      };
    },
  };
}
