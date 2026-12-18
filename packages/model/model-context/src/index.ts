import { eventMessage } from '@mini-harness/session-event-delivery';
import { deliveredMessage } from '@mini-harness/session-transcript';
import {
  defineProjection,
  recordIn,
  type SessionLogPort,
  type SessionLogReader,
  type SessionEntry,
} from '@mini-harness/session-log';
import { freezeJson } from '@mini-harness/immutable-json';
import {
  RequestMessages,
  type InputMeasurement,
  type NativeMessage,
  type ToolCallPart,
} from '@mini-harness/llm';
import type { ModelChoice } from '@mini-harness/llm';
import type { RecordPresentation } from '@mini-harness/record-presentation';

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

type PendingCall = { entryId: string; call: ToolCallPart; timestamp: number };
type ContextFold = { entries: SourcedMessage[]; pending: Map<string, PendingCall> };

/** A history prefix may end inside a tool batch. Complete only the model projection. */
function appendMissing(entries: SourcedMessage[], pending: ReadonlyMap<string, PendingCall>) {
  for (const { entryId, call, timestamp } of pending.values()) {
    const message: NativeMessage = {
      role: 'toolResult',
      toolCallId: call.id,
      toolName: call.name,
      content: [{ type: 'text', text: 'Tool result unavailable in this history.' }],
      state: 'cancelled',
      timestamp,
    };
    freezeJson(message);
    entries.push(Object.freeze({ entryId, message }));
  }
}

function finishBatch({ entries, pending }: ContextFold) {
  appendMissing(entries, pending);
  pending.clear();
}

function acceptMessage(state: ContextFold, entry: SourcedMessage) {
  const { message, entryId } = entry;
  if (message.role === 'toolResult') state.pending.delete(message.toolCallId);
  else finishBatch(state);
  state.entries.push(entry);
  if (message.role === 'assistant')
    for (const call of message.content)
      if (call.type === 'toolCall')
        state.pending.set(call.id, { entryId, call, timestamp: message.timestamp });
}

const contextProjection = defineProjection({
  source: 'branch',
  initial: (): ContextFold => ({ entries: [], pending: new Map() }),
  apply(state, entry, log) {
    const splice = contextSplice(entry);
    if (splice) {
      finishBatch(state);
      applyReplacements(state.entries, splice.replacements, entry.id);
      const first = splice.replacements.at(-1);
      if (!first) return;
      // A splice can change the batch immediately to its left; earlier batches are settled.
      let boundary = first.start;
      while (boundary && state.entries[boundary - 1]?.message.role === 'toolResult') boundary--;
      if (boundary && state.entries[boundary - 1]?.message.role === 'assistant') boundary--;
      for (const item of state.entries.splice(boundary)) acceptMessage(state, item);
    } else {
      const message = deliveredMessage(log, entry)?.message ?? eventMessage(log, entry);
      if (message) acceptMessage(state, Object.freeze({ entryId: entry.id, message }));
    }
  },
  view(state, _log, leafId): SessionContext {
    const entries = state.entries.slice();
    appendMissing(entries, state.pending);
    return Object.freeze({ leafId, entries: Object.freeze(entries) });
  },
});

export const modelContext = contextProjection;

export function modelMessages(log: SessionLogReader, leafId = log.leafId) {
  return modelContext(log, leafId).entries.map(({ message }) => message);
}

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
