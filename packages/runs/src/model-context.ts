import { messageRecord, transcriptMessage } from './transcript.ts';
import { RequestMessages, type InputMeasurement, type NativeMessage } from '@mini-harness/llm/api';
import type { ModelChoice, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import {
  recordIn,
  type SessionLogPort,
  type SessionLogReader,
  type SessionEntry,
} from '@mini-harness/sessions/log-api';
import type { RecordPresentation } from '@mini-harness/sessions/display-record';
import { acceptToolResult, originalMessage, toolRecord } from './tool-journal.ts';
import { toolFailure } from '@mini-harness/tools/execution';
import type { ToolCallPart } from '@mini-harness/llm/api';

/** Changes relative to the parent branch's model context, not a copied transcript. */
export interface MessagePatch {
  start: number;
  deleteCount: number;
  insert: NativeMessage[];
}

export function applyMessagePatch(messages: NativeMessage[], patch: MessagePatch, end = messages.length) {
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

export interface SessionContext {
  leafId: string | null;
  /** Effective messages on the selected branch after applying replacements. */
  contextMessages: NativeMessage[];
  /** Original entry IDs parallel to contextMessages. Synthetic entries use their replacement record ID. */
  contextEntryIds: string[];
  model?: ModelChoice;
  thinkingLevel?: ThinkingLevel;
}

interface ContextSplice {
  replacements: ContextReplacement[];
  measurement?: InputMeasurement & { model: ModelChoice };
}

const namespace = 'context-management/splice';

export function contextSplice(entry: SessionEntry): ContextSplice | undefined {
  return recordIn<ContextSplice>(entry, namespace)?.data;
}

export function applyReplacements(
  { contextMessages, contextEntryIds }: SessionContext,
  replacements: ContextReplacement[],
  id: string,
) {
  let end = contextMessages.length;
  for (const patch of replacements) {
    const { start, deleteCount, insert, preserveSource } = patch;
    if (deleteCount === 0 || (preserveSource && (!Array.isArray(insert) || insert.length !== deleteCount)))
      throw new Error('Invalid context replacement interval');
    applyMessagePatch(contextMessages, patch, end);
    end = start;
    if (!preserveSource) contextEntryIds.splice(start, deleteCount, ...insert.map(() => id));
  }
}

const contexts = new WeakMap<SessionLogReader, SessionContext>();

export function modelContext(log: SessionLogReader, leafId = log.leafId): SessionContext {
  const cached = contexts.get(log);
  if (cached?.leafId === leafId) return structuredClone(cached);
  const records: SessionEntry[] = [];
  let ancestor = leafId;
  while (ancestor !== null && ancestor !== cached?.leafId) {
    const entry = log.entry(ancestor);
    if (!entry) throw new Error('Unknown session branch');
    records.push(entry);
    ancestor = entry.parentId;
  }
  const state: SessionContext =
    cached && cached.leafId === ancestor
      ? {
          ...cached,
          contextMessages: [...cached.contextMessages],
          contextEntryIds: [...cached.contextEntryIds],
        }
      : { leafId: null, contextMessages: [], contextEntryIds: [] };
  for (const entry of records.reverse()) {
    const selection = transcriptMessage(entry)?.selection;
    if (selection) ({ model: state.model, thinkingLevel: state.thinkingLevel } = selection);
    const splice = contextSplice(entry);
    if (splice) applyReplacements(state, splice.replacements, entry.id);
    else {
      const message = originalMessage(log, entry);
      if (message) {
        state.contextMessages.push(message);
        state.contextEntryIds.push(entry.id);
      }
    }
  }
  state.leafId = leafId;
  if (leafId === log.leafId) contexts.set(log, state);
  return structuredClone(state);
}

export function replaceContext(
  log: SessionLogPort,
  data: ContextSplice,
  leafId: string | null,
  displays?: readonly RecordPresentation[],
) {
  if (!data.replacements.length) throw new Error('Invalid context replacement');
  const context = modelContext(log, leafId);
  applyReplacements(context, data.replacements, '');
  const checker = new RequestMessages();
  checker.append(context.contextMessages);
  checker.complete();
  return log.append({ type: 'plugin-record', namespace, data, displays }, leafId);
}

/** Never retry an unknown tool outcome after restart or provider failure. */
export function closeUnfinishedTools(log: SessionLogPort, cancelled = false) {
  const pending = new Map<string, ToolCallPart>();
  for (const message of modelContext(log).contextMessages) {
    if (message.role === 'assistant')
      for (const part of message.content) if (part.type === 'toolCall') pending.set(part.id, part);
    if (message.role === 'toolResult') pending.delete(message.toolCallId);
  }
  if (!pending.size) return;
  const branch = new Set(log.branch().map(({ id }) => id));
  const executed = new Map(
    log.entries().flatMap((entry) => {
      const record = toolRecord(entry);
      return record?.type === 'execution' && record.parentId !== null && branch.has(record.parentId)
        ? [[record.result.toolCallId, record] as const]
        : [];
    }),
  );
  for (const call of pending.values()) {
    const execution = executed.get(call.id);
    if (execution) acceptToolResult(log, execution.id, execution.result.content);
    else
      log.append(
        messageRecord({
          message: toolFailure(
            call,
            cancelled ? 'Tool call interrupted' : 'Execution stopped before a durable result was recorded.',
            'cancelled',
          ),
        }),
      );
  }
}
