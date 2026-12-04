import { userContent } from './user-content.ts';
import type { RecordPresentation, SessionDisplayRecord } from './shared/display-record.ts';
import type { NativeMessage } from '@mini-harness/llm/api';
import type { ViewMessage } from './shared/message.ts';
import type { SessionEntry, SessionEvent } from './log-api.ts';

export function displayMessage<M extends NativeMessage>(
  entry: SessionEntry,
  message: M,
  runId?: string,
  toolArguments?: unknown,
): Extract<ViewMessage, { role: M['role'] }>;
export function displayMessage(
  entry: SessionEntry,
  message: NativeMessage,
  runId?: string,
  toolArguments?: unknown,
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
    case 'toolResult': {
      const { details, detailKeys } = message;
      return {
        ...fields,
        role: 'toolResult',
        content: message.content,
        toolName: message.toolName,
        toolCallId: message.toolCallId,
        toolState: message.state,
        arguments: toolArguments,
        elapsedMs: (entry.type === 'message' ? entry.elapsedMs : undefined) ?? message.elapsedMs,
        details:
          details && detailKeys
            ? Object.fromEntries(
                detailKeys.filter((key) => Object.hasOwn(details, key)).map((key) => [key, details[key]]),
              )
            : undefined,
      };
    }
  }
}

/** Select content explicitly from the event, without interpreting its business meaning. */
export function displayContent(event: SessionEvent, display: RecordPresentation): unknown {
  if (!display.source) return display.content;
  let value: unknown = event;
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

export function displayRecords(entry: SessionEntry, runId?: string): SessionDisplayRecord[] {
  return (entry.displays ?? []).map((display, index, all) => ({
    type: 'record',
    id: display.id ?? (all.length === 1 ? entry.id : entry.id + ':' + index),
    ...(runId && { runId }),
    plugin: display.owner.pluginId,
    instanceId: display.owner.instanceId,
    kind: display.kind,
    title: display.title,
    content: displayContent(entry, display),
  }));
}
