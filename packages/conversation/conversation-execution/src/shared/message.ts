import type { SessionDisplayRecord } from '@mini-harness/sessions/display-record';
import type { MessageOrigin } from '@mini-harness/input/message';
import type { NativeAssistantMessage, NativeContent, TextPart } from '@mini-harness/llm/api';

export type MessageContent = readonly NativeContent[];

export interface ViewAttachment {
  readonly name: string;
  readonly mimeType: string;
  readonly id?: string;
  readonly size?: number;
  readonly data?: string;
}

interface MessageFields {
  type: 'message';
  id: string;
  parentId: string | null;
  timestamp: number;
}

interface UserViewMessage extends MessageFields {
  role: 'user';
  content: TextPart[];
  attachments: ViewAttachment[];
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
