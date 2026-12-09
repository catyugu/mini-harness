import { imageMimeType } from '@mini-harness/input/attachment';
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
      const {
        userText,
        attachments,
        images = message.content.filter((part) => part.type === 'image'),
      } = data.presentation;
      let imageIndex = 0;
      return {
        ...fields,
        role: 'user',
        text: userText,
        attachments: attachments.map((file) =>
          imageMimeType.test(file.mimeType) ? { ...file, data: images[imageIndex++]!.data } : file,
        ),
        messageId: data.messageId,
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
