import { eventDelivery, eventMessage } from './session-events.ts';
import { transcriptMessage } from './transcript.ts';
import { toolFailure } from '@mini-harness/tools/execution';
import { defineProjection } from '@mini-harness/sessions/projection';
import { freezeJson } from '@mini-harness/platform/json';
import {
  RequestMessages,
  type InputMeasurement,
  type NativeMessage,
  type ToolCallPart,
} from '@mini-harness/llm/api';
import type { ModelChoice, ResolvedModelOptions } from '@mini-harness/llm/vocabulary';
import {
  recordIn,
  type SessionLogPort,
  type SessionLogReader,
  type SessionEntry,
} from '@mini-harness/sessions/log-api';
import type { RecordPresentation } from '@mini-harness/sessions/display-record';
import { storedMessage } from './tool-journal.ts';

export { storedMessage };

/** Changes relative to the parent branch's model context, not a copied transcript. */
export interface MessagePatch<Message = NativeMessage> {
  start: number;
  deleteCount: number;
  insert: readonly Message[];
}

export function applyMessagePatch<Message>(
  messages: Message[],
  patch: MessagePatch<Message>,
  end = messages.length,
) {
  const { start, deleteCount, insert } = patch;
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(deleteCount) ||
    deleteCount < 0 ||
    start + deleteCount > end ||
    !Array.isArray(insert)
  )
    throw new Error('Invalid message splice');
  messages.splice(start, deleteCount, ...insert);
}

/** Replace intervals of the parent branch's effective context atomically. */
export interface ContextReplacement extends MessagePatch {
  /** Keep the original content reference for one-for-one edits. */
  preserveSource?: true;
}

interface SourcedMessage {
  readonly entryId: string;
  readonly message: NativeMessage;
}

export interface SessionContext {
  readonly leafId: string | null;
  readonly entries: readonly SourcedMessage[];
}

interface ContextSplice {
  replacements: readonly ContextReplacement[];
  measurement?: InputMeasurement & { model: ModelChoice };
}

const namespace = 'context-management/splice';

export function contextSplice(entry: SessionEntry): ContextSplice | undefined {
  return recordIn<ContextSplice>(entry, namespace)?.data;
}

function applyReplacements(
  entries: SourcedMessage[],
  replacements: readonly ContextReplacement[],
  replacementId: string,
) {
  let end = entries.length;
  for (const patch of replacements) {
    const { start, deleteCount, insert, preserveSource } = patch;
    if (deleteCount === 0 || !Array.isArray(insert) || (preserveSource && insert.length !== deleteCount))
      throw new Error('Invalid context replacement interval');
    applyMessagePatch(
      entries,
      {
        start,
        deleteCount,
        insert: insert.map((message, index) =>
          Object.freeze({
            entryId: preserveSource ? entries[start + index]?.entryId : replacementId,
            message,
          }),
        ),
      },
      end,
    );
    end = start;
  }
}

/** A history prefix may end inside a tool batch. Complete only the model projection. */
function completeEntries(entries: readonly SourcedMessage[]) {
  const result: SourcedMessage[] = [];
  const pending = new Map<string, { entryId: string; call: ToolCallPart; timestamp: number }>();
  const flush = () => {
    for (const { entryId, call, timestamp } of pending.values()) {
      const message = {
        ...toolFailure(call, 'Tool result unavailable in this history.', 'cancelled'),
        timestamp,
      };
      freezeJson(message);
      result.push(Object.freeze({ entryId, message }));
    }
    pending.clear();
  };
  for (const entry of entries) {
    const { message, entryId } = entry;
    if (message.role === 'toolResult') pending.delete(message.toolCallId);
    else flush();
    result.push(entry);
    if (message.role === 'assistant')
      for (const call of message.content)
        if (call.type === 'toolCall') pending.set(call.id, { entryId, call, timestamp: message.timestamp });
  }
  flush();
  return result;
}

function completeContext(context: SessionContext): SessionContext {
  const entries = completeEntries(context.entries);
  return entries.length === context.entries.length
    ? context
    : Object.freeze({ leafId: context.leafId, entries: Object.freeze(entries) });
}

const contextProjection = defineProjection({
  source: 'branch',
  initial: () => ({ entries: [] as SourcedMessage[], leafId: null as string | null }),
  apply(state, entry, log) {
    const splice = contextSplice(entry);
    if (splice) {
      state.entries = completeEntries(state.entries);
      applyReplacements(state.entries, splice.replacements, entry.id);
    } else {
      const message = storedMessage(log, entry)?.message ?? eventMessage(log, entry);
      if (message) state.entries.push(Object.freeze({ entryId: entry.id, message }));
    }
    state.leafId = entry.id;
  },
  view: ({ entries, leafId }): SessionContext =>
    Object.freeze({ leafId, entries: Object.freeze([...entries]) }),
});

export function modelContext(log: SessionLogReader, leafId = log.leafId): SessionContext {
  return completeContext(contextProjection(log, leafId));
}

export function modelMessages(log: SessionLogReader, leafId = log.leafId) {
  return modelContext(log, leafId).entries.map(({ message }) => message);
}

const selectionProjection = defineProjection({
  source: 'branch',
  initial: (): { selection?: ResolvedModelOptions } => ({}),
  apply(state, entry) {
    const selection = transcriptMessage(entry)?.selection ?? eventDelivery(entry)?.selection;
    if (selection) state.selection = selection;
  },
  view: (state) => state.selection,
});

export const transcriptSelection = selectionProjection;

export function replaceContext(
  log: SessionLogPort,
  data: ContextSplice,
  leafId: string | null,
  displays?: readonly RecordPresentation[],
) {
  if (!data.replacements.length) throw new Error('Invalid context replacement');
  const entries = [...modelContext(log, leafId).entries];
  applyReplacements(entries, data.replacements, '');
  const checker = new RequestMessages();
  checker.append(entries.map(({ message }) => message));
  checker.complete();
  return log.append({ type: 'plugin-record', namespace, data, ...(displays ? { displays } : {}) }, leafId);
}
