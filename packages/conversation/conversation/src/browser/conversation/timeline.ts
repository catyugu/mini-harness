import {
  entryIdentity,
  recordIdentity,
  isRunning,
  type InboxEntry,
  type LiveRecord,
  type RunHistoryEntry,
} from '../../shared/stream.ts';
import { assistantTextParts, deliveredAnswer } from '../../shared/message.ts';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime';
import type { MessageFooterTarget, RecordPlacement, SessionState } from '../client.ts';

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
  const byRun = new Map<string, string>();
  const footers = new Map<string, AssistantFooter>();
  const lastRow = new Map<string, number>();
  const identity = (run: string) => byRun.get(run) ?? responseIdentity(run);
  function decorate(target: HistoryRow[], id: string, footer?: AssistantFooter) {
    const at = lastRow.get(id);
    if (at === undefined) return;
    const row = target[at] as Turn;
    if (row.footer === footer) return;
    const copy = { ...row };
    if (footer) copy.footer = footer;
    else delete copy.footer;
    target[at] = copy;
  }
  function remember(id: string, footer: AssistantFooter) {
    footers.set(id, footer);
    decorate(prefix, id, footer);
  }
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
    const count = entries.length;
    if (
      placementChanged ||
      previous?.epoch !== data?.epoch ||
      count < processed ||
      (processed && entries[processed - 1] !== last)
    ) {
      byRun.clear();
      footers.clear();
      lastRow.clear();
      prefix = [];
      turn = undefined;
      boundary = null;
      processed = 0;
    }
    let openResponse: string | undefined;
    function finish(target: HistoryRow[]) {
      if (turn?.parts.length) {
        const id = turn.responseId;
        decorate(target, id);
        if (target === prefix) lastRow.set(id, target.length);
        const footer = id !== openResponse && footers.get(id);
        target.push(footer ? { ...turn, footer } : turn);
      }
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
      if (entry.type === 'record' && entry.runId && grouped(entry)) {
        appendRecord(response(prefix, identity(entry.runId)), entry);
      } else if (entry.type !== 'message' || entry.role === 'user') {
        finish(prefix);
        boundary = entryIdentity(entry);
        if (entry.type === 'message') byRun.set(entry.runId, responseIdentity(entry.runId, entry.id));
        if (entry.type === 'continuation') {
          if (!byRun.has(entry.runId)) byRun.set(entry.runId, responseIdentity(entry.runId, entry.id));
          const id = identity(entry.runId);
          const previous = footers.get(id);
          if (previous) remember(id, { ...previous, rawText: '' });
        } else if (hasContent(entry)) prefix.push(entry);
      } else {
        const id = identity(entry.runId);
        const current = response(prefix, id);
        const prior = footers.get(id);
        remember(id, {
          type: 'assistant-turn',
          messages: prior ? [...prior.messages, entry] : [entry],
          rawText: deliveredAnswer(entry.content) ?? '',
        });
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
    const next = prefix.slice();
    if (data?.run && isRunning(data.run)) {
      openResponse = identity(data.run.id);
      decorate(next, openResponse);
    }
    for (const record of data?.records ?? []) {
      if (openResponse && grouped(record)) appendRecord(response(next, openResponse), record);
      else {
        finish(next);
        boundary = recordIdentity(record);
        next.push(record);
      }
    }
    if (data?.partial && openResponse) response(next, openResponse).parts.push({ type: 'partial' });
    const lastPart = turn?.parts.at(-1);
    if (openResponse && turn?.responseId === openResponse && lastPart?.type === 'execution')
      lastPart.active = true;
    finish(next);
    turn = active;
    boundary = committedBoundary;
    for (const entry of data?.inputs ?? [])
      if (entry.mode === 'steer') next.push({ ...entry, type: 'input' });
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
