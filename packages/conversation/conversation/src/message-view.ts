import { presentationParts } from '@mini-harness/input/shared';
import type { NativeMessage } from '@mini-harness/llm';
import { isUserRecord, transcriptMessage } from '@mini-harness/session-transcript';
import type { ViewMessage } from '@mini-harness/conversation-stream';
import type { SessionEntry } from '@mini-harness/session-log';

export function displayMessage(
  entry: SessionEntry,
  message: Exclude<NativeMessage, { role: 'toolResult' }>,
  runId: string,
): ViewMessage {
  const fields = {
    type: 'message' as const,
    id: entry.id,
    parentId: entry.parentId,
    timestamp: message.timestamp,
  };
  switch (message.role) {
    case 'user': {
      const data = transcriptMessage(entry);
      if (!isUserRecord(data)) throw new Error('Missing user input metadata');
      const { userText } = data.presentation;
      return {
        ...fields,
        role: 'user',
        runId,
        text: userText,
        parts: presentationParts(data.presentation),
        ...(data.messageId === undefined ? {} : { messageId: data.messageId }),
        origin: data.origin,
      };
    }
    case 'assistant':
      return {
        ...fields,
        role: 'assistant',
        runId,
        content: message.content,
      };
  }
}
