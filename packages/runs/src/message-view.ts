import { userContent } from './user-content.ts';
import type { NativeMessage } from '@mini-harness/llm/api';
import { isUserRecord, transcriptMessage } from './transcript.ts';
import type { ViewMessage } from './shared/message.ts';
import type { SessionEntry } from '@mini-harness/sessions/log-api';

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
    case 'user': {
      const data = transcriptMessage(entry);
      if (!isUserRecord(data)) throw new Error('Missing user input metadata');
      return {
        ...fields,
        role: 'user',
        ...userContent(message.content, data.presentation),
        inboxId: data.inboxId,
        origin: data.origin,
      };
    }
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
        elapsedMs: message.elapsedMs,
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
