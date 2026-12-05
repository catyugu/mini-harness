import { validateNativeMessage, type NativeMessage } from '@mini-harness/llm/api';
import { isThinkingLevel, type ModelChoice, type ThinkingLevel } from '@mini-harness/llm/vocabulary';
import type { MessageOrigin, PreparedMessage } from '@mini-harness/input/message';
import { recordIn, type SessionEntry } from '@mini-harness/sessions/log-api';
import type { PluginRecord } from '@mini-harness/sessions/records';

export const transcriptNamespace = 'conversation/message';

interface MessageRecord {
  message: NativeMessage;
  presentation?: PreparedMessage;
  inboxId?: string;
  origin?: MessageOrigin;
  selection?: { model: ModelChoice; thinkingLevel?: ThinkingLevel };
}

function validate({ message, selection }: MessageRecord) {
  validateNativeMessage(message);
  if (
    selection &&
    (message.role !== 'user' ||
      typeof selection.model?.provider !== 'string' ||
      typeof selection.model.id !== 'string' ||
      (selection.thinkingLevel !== undefined && !isThinkingLevel(selection.thinkingLevel)))
  )
    throw new Error('Invalid user model selection');
}

export function transcriptMessage(entry: SessionEntry | undefined) {
  const record = recordIn<MessageRecord>(entry, transcriptNamespace);
  if (!record) return;
  validate(record.data);
  return record.data;
}

export function messageRecord(data: MessageRecord): PluginRecord<MessageRecord> {
  validate(data);
  return {
    type: 'plugin-record',
    namespace: transcriptNamespace,
    data,
    attachments: data.presentation?.attachments.flatMap(({ id }) => id ?? []),
  };
}
