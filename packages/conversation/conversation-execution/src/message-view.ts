import { originalAttachments } from './original-attachments.ts';
import type { NativeMessage } from '@mini-harness/llm/api';
import { isUserRecord, transcriptMessage } from './transcript.ts';
import type { ViewMessage } from './shared/message.ts';
import type { SessionEntry } from '@mini-harness/sessions/log-api';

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
      return {
        ...fields,
        role: 'user',
        content: [{ type: 'text', text: data.presentation.userText }],
        attachments: originalAttachments(message.content, data.presentation),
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
