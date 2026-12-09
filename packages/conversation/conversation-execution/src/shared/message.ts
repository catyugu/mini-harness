import type { SessionDisplayRecord } from '@mini-harness/sessions/display-record';
import type { MessageOrigin, StoredAttachment } from '@mini-harness/input/message-types';
import type { NativeAssistantMessage, NativeContent } from '@mini-harness/llm/message';

export type MessageContent = readonly NativeContent[];

interface MessageFields {
  type: 'message';
  id: string;
  parentId: string | null;
  timestamp: number;
}

interface UserViewMessage extends MessageFields {
  role: 'user';
  text: string;
  attachments: readonly StoredAttachment[];
  messageId?: string;
  origin: MessageOrigin;
}

interface AssistantViewMessage extends MessageFields {
  role: 'assistant';
  runId: string;
  content: NativeAssistantMessage['content'];
}

export type ViewMessage = UserViewMessage | AssistantViewMessage;

export type HistoryEntry = ViewMessage | (SessionDisplayRecord & { runId?: string });

export function isViewMessage(entry: { type: string }): entry is ViewMessage {
  return entry.type === 'message';
}
