import { isRunning, type InboxEntry, type LiveRecord, type RunHistoryEntry } from '../../shared/stream.ts';
import { assistantTextParts, deliveredAnswer } from '../../shared/message.ts';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime';
import type { MessageFooterTarget, RecordPlacement, SessionState } from '../client.ts';

export function hasContent(entry: RunHistoryEntry) {
  if (entry.type === 'continuation') return false;
  if (entry.type !== 'message') return true;
  if (entry.role === 'user') return Boolean(entry.text || entry.attachments.length);
  return entry.content.some((part) => part.type === 'text' && Boolean(part.text));
}

export type TurnPart = { type: 'text'; id: string; text: string } | { type: 'partial' } | LiveRecord;
type AssistantFooter = Extract<MessageFooterTarget, { type: 'assistant-turn' }>;

const responseIdentity = (runId: string, boundary: string | null = null) => JSON.stringify([runId, boundary]);

/** Committed delivery facts determine response spans, regardless of record placement. */
function projectResponses(entries: readonly RunHistoryEntry[]) {
  const byRun = new Map<string, string>();
  const byEntry = new Map<string, string>();
  const footers = new Map<string, AssistantFooter>();
  for (const entry of entries) {
    if (entry.type === 'termination') continue;
    const { runId } = entry;
    if (!runId) continue;
    if (entry.type === 'message' && entry.role === 'user') {
      byRun.set(runId, responseIdentity(runId, entry.id));
      continue;
    }
    if (entry.type === 'continuation' && !byRun.has(runId))
      byRun.set(runId, responseIdentity(runId, entry.id));
    const identity = byRun.get(runId) ?? responseIdentity(runId);
    byEntry.set(entry.id, identity);
    const previous = footers.get(identity);
    if (entry.type === 'continuation') {
      if (previous) footers.set(identity, { ...previous, rawText: '' });
    } else if (entry.type === 'message' && entry.role === 'assistant') {
      footers.set(identity, {
        type: 'assistant-turn',
        messages: previous ? [...previous.messages, entry] : [entry],
        rawText: deliveredAnswer(entry.content) ?? '',
      });
    }
  }
  return { byRun, byEntry, footers };
}

interface Turn {
  type: 'turn';
  id: string;
  responseId: string;
  execution: TurnPart[];
  reply: TurnPart[];
  footer?: AssistantFooter;
}
export type HistoryRow =
  | Exclude<RunHistoryEntry, { role: 'assistant' } | { type: 'continuation' }>
  | (InboxEntry & { type: 'input' })
  | Turn;

function clone(turn: Turn | undefined): Turn | undefined {
  return (
    turn && {
      ...turn,
      execution: [...turn.execution],
      reply: [...turn.reply],
    }
  );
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
  let segment = 0;
  let logical = projectResponses([]);
  const decorated = new WeakMap<Turn, { footer: AssistantFooter; row: Turn }>();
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
      data?.inputs === previous?.inputs &&
      data?.records === previous?.records &&
      Boolean(data?.partial) === Boolean(previous?.partial) &&
      data?.run?.id === previous?.run?.id &&
      data?.run?.state === previous?.run?.state
    )
      return rows;
    const entries = data?.timeline ?? [];
    if (data?.timeline !== previous?.timeline) logical = projectResponses(entries);
    const count = entries.length;
    if (placementChanged || count < processed || (processed && entries[processed - 1] !== last)) {
      prefix = [];
      turn = undefined;
      segment = 0;
      processed = 0;
    } else turn = clone(turn);
    function finish(target: HistoryRow[]) {
      if (turn && (turn.execution.length || turn.reply.length)) target.push(turn);
      turn = undefined;
    }
    function response(target: HistoryRow[], identity: string): Turn {
      if (turn?.responseId !== identity) finish(target);
      return (turn ??= {
        type: 'turn',
        id: JSON.stringify([identity, segment++]),
        responseId: identity,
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
      const identity = logical.byEntry.get(entry.id);
      if (entry.type === 'continuation') {
        if (turn && turn.responseId === identity) {
          turn.execution.push(...turn.reply);
          turn.reply = [];
        }
      } else if (entry.type === 'record' && identity && grouped(entry)) {
        appendRecord(response(prefix, identity), entry);
      } else if (entry.type !== 'message' || entry.role === 'user') {
        finish(prefix);
        if (hasContent(entry)) prefix.push(entry);
      } else {
        const current = response(prefix, identity!);
        const parts: Extract<TurnPart, { type: 'text' }>[] = assistantTextParts(entry.content).map(
          ({ index, text }) => ({ type: 'text', id: entry.id + ':' + index, text }),
        );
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
    last = entries[count - 1];
    const active = turn;
    const committedSegment = segment;
    turn = clone(active);
    const tail: HistoryRow[] = [];
    const running = data?.run && isRunning(data.run) ? data.run : undefined;
    const openResponse = running && (logical.byRun.get(running.id) ?? responseIdentity(running.id));
    for (const record of data?.records ?? []) {
      if (openResponse && grouped(record)) appendRecord(response(tail, openResponse), record);
      else {
        finish(tail);
        tail.push(record);
      }
    }
    if (data?.partial && openResponse) response(tail, openResponse).reply.push({ type: 'partial' });
    finish(tail);
    turn = active;
    segment = committedSegment;
    const next: HistoryRow[] = [
      ...prefix,
      ...tail,
      ...(data?.inputs ?? [])
        .filter((entry) => entry.mode === 'steer')
        .map((entry) => ({
          ...entry,
          type: 'input' as const,
        })),
    ];
    const seen = new Set<string>();
    for (let index = next.length - 1; index >= 0; index--) {
      const row = next[index]!;
      if (row.type !== 'turn' || seen.has(row.responseId)) continue;
      seen.add(row.responseId);
      const footer = logical.footers.get(row.responseId);
      if (!footer || row.responseId === openResponse) continue;
      let cached = decorated.get(row);
      if (cached?.footer !== footer) {
        cached = { footer, row: { ...row, footer } };
        decorated.set(row, cached);
      }
      next[index] = cached.row;
    }
    rows = next;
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
