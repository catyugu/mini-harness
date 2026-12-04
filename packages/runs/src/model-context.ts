import { RequestMessages, type InputMeasurement, type NativeMessage } from '@mini-harness/llm/api';
import type { ModelChoice, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import type { SessionLogPort, SessionLogReader, SessionEntry } from '@mini-harness/sessions/log-api';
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

const owner = { pluginId: 'context-management', instanceId: 'context-management' };
const key = 'context:splice';

export function contextSplice(entry: SessionEntry): ContextSplice | undefined {
  if (
    entry.type === 'plugin-record' &&
    entry.owner.instanceId === owner.instanceId &&
    entry.owner.pluginId === owner.pluginId &&
    entry.key?.startsWith(key + ':')
  )
    return entry.data as ContextSplice;
}

export function applyReplacements(
  { contextMessages, contextEntryIds }: SessionContext,
  replacements: ContextReplacement[],
  id: string,
) {
  let end = contextMessages.length;
  for (const { start, deleteCount, insert, preserveSource } of replacements) {
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(deleteCount) ||
      start < 0 ||
      deleteCount < 1 ||
      start + deleteCount > end ||
      !Array.isArray(insert) ||
      (preserveSource && insert.length !== deleteCount)
    )
      throw new Error('Invalid context replacement interval');
    end = start;
    contextMessages.splice(start, deleteCount, ...insert);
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
    if (entry.type === 'message' && entry.selection) {
      state.model = entry.selection.model;
      state.thinkingLevel = entry.selection.thinkingLevel;
    }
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
  return log.append(
    { type: 'plugin-record', owner, key: key + ':' + crypto.randomUUID(), data, displays },
    leafId,
  );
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
      log.append({
        type: 'message',
        message: toolFailure(
          call,
          cancelled ? 'Tool call interrupted' : 'Execution stopped before a durable result was recorded.',
          'cancelled',
        ),
      });
  }
}

