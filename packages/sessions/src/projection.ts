import { userContent } from './user-content.ts';
import type { RecordPresentation, SessionDisplayRecord } from './shared/display-record.ts';
import type { NativeMessage, NativeToolMessage } from '@mini-harness/llm/api';
import type { ViewMessage } from './shared/message.ts';
import type {
  ContextReplacement,
  SessionContext,
  SessionEntry,
  SessionEvent,
  SessionProjection,
} from './log-api.ts';
import { applyContentDelta } from './content-delta.ts';

export function projectMessage(
  entry: SessionEntry,
  execution: (id: string) => NativeToolMessage | undefined,
): NativeMessage | undefined {
  if (entry.type === 'message') return entry.message;
  if (entry.type !== 'tool-accepted') return;
  const result = execution(entry.executionId);
  if (!result) throw new Error('Missing completed tool execution');
  const content = entry.contentDelta
    ? (JSON.parse(
        applyContentDelta(JSON.stringify(result.content), entry.contentDelta),
      ) as typeof result.content)
    : result.content;
  return { ...result, content };
}

export function displayMessage<M extends Extract<NativeMessage, { role: 'user' | 'assistant' }>>(
  entry: SessionEntry,
  message: M,
  runId?: string,
): Extract<ViewMessage, { role: M['role'] }>;
export function displayMessage(
  entry: SessionEntry,
  message: Extract<NativeMessage, { role: 'user' | 'assistant' }>,
  runId?: string,
): ViewMessage {
  const fields = {
    type: 'message' as const,
    id: entry.id,
    parentId: entry.parentId,
    runId,
    timestamp: message.timestamp,
  };
  switch (message.role) {
    case 'user':
      return {
        ...fields,
        role: 'user',
        ...userContent(message.content, entry.type === 'message' ? entry.presentation : undefined),
        ...(entry.type === 'message' && {
          submissionId: entry.submissionId,
          inboxId: entry.inboxId,
          origin: entry.origin,
        }),
      };
    case 'assistant':
      return {
        ...fields,
        role: 'assistant',
        content: message.content,
        error:
          !runId && message.stopReason === 'error'
            ? (message.errorMessage ?? 'Model request failed')
            : undefined,
      };
  }
}

/** Select content explicitly from the event, without interpreting its business meaning. */
export function displayContent(
  event: SessionEvent,
  display: RecordPresentation,
  message?: NativeMessage,
): unknown {
  if (!display.source) return display.content;
  let value: unknown = message && event.type !== 'message' ? { ...event, message } : event;
  for (const key of display.source) {
    if (
      (typeof key !== 'string' && (typeof key !== 'number' || !Number.isSafeInteger(key) || key < 0)) ||
      !value ||
      typeof value !== 'object' ||
      !Object.hasOwn(value, key)
    )
      throw new Error('Invalid record display source');
    value = (value as Record<string | number, unknown>)[key];
  }
  return value;
}

export function displayRecords(
  entry: SessionEntry,
  runId?: string,
  message?: NativeMessage,
): SessionDisplayRecord[] {
  return (entry.displays ?? []).map((display, index, all) => ({
    type: 'record',
    id: display.id ?? (all.length === 1 ? entry.id : entry.id + ':' + index),
    ...(runId && { runId }),
    plugin: display.owner.pluginId,
    instanceId: display.owner.instanceId,
    kind: display.kind,
    title: display.title,
    content: displayContent(entry, display, message),
    ...(display.metadata !== undefined && { metadata: display.metadata }),
  }));
}

export function newContext(): SessionContext {
  return { leafId: null, contextMessages: [], contextEntryIds: [] };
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

export function projectContextEntry(state: SessionContext, entry: SessionEntry, message?: NativeMessage) {
  state.leafId = entry.id;
  if (entry.type === 'model') state.model = entry.model;
  if (entry.type === 'thinking') state.thinkingLevel = entry.level ?? undefined;
  if (entry.type === 'message' && entry.selection) {
    state.model = entry.selection.model;
    state.thinkingLevel = entry.selection.thinkingLevel;
  }
  if (message) {
    state.contextMessages.push(message);
    state.contextEntryIds.push(entry.id);
    return;
  }
  if (entry.type === 'context-replace') applyReplacements(state, entry.replacements, entry.id);
}

/** Read projections are pure and never write synthetic history back into the transcript. */
export function projectLog(
  branch: SessionEntry[],
  execution: (id: string) => NativeToolMessage | undefined,
  context: SessionContext,
): SessionProjection {
  const state: SessionProjection = { ...context, timeline: [], timelineSequences: [] };
  for (const entry of branch) {
    const start = state.timeline.length;
    const message = projectMessage(entry, execution);
    state.timeline.push(...displayRecords(entry, undefined, message));
    if (message && message.role !== 'toolResult') state.timeline.push(displayMessage(entry, message));
    for (let index = start; index < state.timeline.length; index++) state.timelineSequences.push(entry.seq);
  }
  return state;
}
