import { isRunning, type InboxEntry, type RunHistoryEntry } from '@mini-harness/conversation-stream';
import { type LiveRecord } from '@mini-harness/record-presentation';
import { assistantTextParts, deliveredAnswer } from '@mini-harness/conversation-stream';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime';
import type { MessageFooterTarget, RecordPlacement } from '../../client.ts';
import type { SessionState } from '@mini-harness/client-sessions/client';

export function hasContent(entry: RunHistoryEntry) {
  if (entry.type === 'continuation') return false;
  if (entry.type !== 'message') return true;
  if (entry.role === 'user') return Boolean(entry.text || Object.keys(entry.parts).length);
  return entry.content.some((part) => part.type === 'text' && Boolean(part.text));
}

export interface ExecutionPart {
  type: 'execution';
  id: string;
  records: LiveRecord[];
  active: boolean;
}
export type TurnPart = { type: 'text'; id: string; text: string } | { type: 'partial' } | ExecutionPart;
type AssistantFooter = Extract<MessageFooterTarget, { type: 'assistant-turn' }>;

const responseIdentity = (runId: string, boundary: string | null = null) => JSON.stringify([runId, boundary]);
export const recordIdentity = (record: LiveRecord) => JSON.stringify([record.instanceId, record.id]);
const entryIdentity = (entry: RunHistoryEntry) =>
  entry.type === 'record' ? recordIdentity(entry) : entry.type + ':' + entry.id;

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
    byEntry.set(entryIdentity(entry), identity);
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
  parts: TurnPart[];
  footer?: AssistantFooter;
}
export type HistoryRow =
  | Exclude<RunHistoryEntry, { role: 'assistant' } | { type: 'continuation' }>
  | (InboxEntry & { type: 'input' })
  | Turn;

function clone(turn: Turn | undefined): Turn | undefined {
  if (!turn) return;
  const parts = [...turn.parts];
  const last = parts.at(-1);
  if (last?.type === 'execution') parts[parts.length - 1] = { ...last, records: [...last.records] };
  return { ...turn, parts };
}

function appendRecord(turn: Turn, record: LiveRecord) {
  const last = turn.parts.at(-1);
  if (last?.type === 'execution') last.records.push(record);
  else {
    // The preceding boundary, not the first record, survives out-of-order tool settlement.
    const id = last?.type === 'text' ? last.id : turn.id;
    turn.parts.push({ type: 'execution', id, records: [record], active: false });
  }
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
  let boundary: string | null = null;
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
      boundary = null;
      processed = 0;
    } else turn = clone(turn);
    function finish(target: HistoryRow[]) {
      if (turn?.parts.length) target.push(turn);
      turn = undefined;
    }
    function response(target: HistoryRow[], identity: string): Turn {
      if (turn?.responseId !== identity) finish(target);
      return (turn ??= {
        type: 'turn',
        id: JSON.stringify([identity, boundary]),
        responseId: identity,
        parts: [],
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
      const identity = logical.byEntry.get(entryIdentity(entry));
      if (entry.type === 'continuation') {
        finish(prefix);
        boundary = entryIdentity(entry);
      } else if (entry.type === 'record' && identity && grouped(entry)) {
        appendRecord(response(prefix, identity), entry);
      } else if (entry.type !== 'message' || entry.role === 'user') {
        finish(prefix);
        boundary = entryIdentity(entry);
        if (hasContent(entry)) prefix.push(entry);
      } else {
        const current = response(prefix, identity!);
        const parts: Extract<TurnPart, { type: 'text' }>[] = assistantTextParts(entry.content).map(
          ({ index, text }) => ({ type: 'text', id: entry.id + ':' + index, text }),
        );
        const first = parts[0];
        const previous = current.parts.at(-1);
        if (first && first.id === entry.id + ':0' && previous?.type === 'text') {
          current.parts[current.parts.length - 1] = {
            ...previous,
            text: previous.text + '\n\n' + first.text,
          };
          current.parts.push(...parts.slice(1));
        } else current.parts.push(...parts);
      }
    }
    last = entries[count - 1];
    const active = turn;
    const committedBoundary = boundary;
    turn = clone(active);
    const tail: HistoryRow[] = [];
    const running = data?.run && isRunning(data.run) ? data.run : undefined;
    const openResponse = running && (logical.byRun.get(running.id) ?? responseIdentity(running.id));
    for (const record of data?.records ?? []) {
      if (openResponse && grouped(record)) appendRecord(response(tail, openResponse), record);
      else {
        finish(tail);
        boundary = recordIdentity(record);
        tail.push(record);
      }
    }
    if (data?.partial && openResponse) response(tail, openResponse).parts.push({ type: 'partial' });
    const lastPart = turn?.parts.at(-1);
    if (openResponse && turn?.responseId === openResponse && lastPart?.type === 'execution')
      lastPart.active = true;
    finish(tail);
    turn = active;
    boundary = committedBoundary;
    const next = [...prefix, ...tail];
    for (const entry of data?.inputs ?? [])
      if (entry.mode === 'steer') next.push({ ...entry, type: 'input' });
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
