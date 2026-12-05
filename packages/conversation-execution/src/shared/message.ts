import type { SessionDisplayRecord } from '@mini-harness/sessions/display-record';
import type { MessageOrigin } from '@mini-harness/input/message';
import type {
  NativeAssistantMessage,
  NativeContent,
  NativeToolMessage,
  TextPart,
  ToolResultState,
} from '@mini-harness/llm/api';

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
  inboxId?: string;
  origin: MessageOrigin;
}

interface AssistantViewMessage extends MessageFields {
  role: 'assistant';
  runId: string;
  content: NativeAssistantMessage['content'];
}

interface ToolViewMessage extends MessageFields {
  role: 'toolResult';
  runId: string;
  content: NativeToolMessage['content'];
  toolName: string;
  toolCallId: string;
  toolState: ToolResultState;
  arguments?: unknown;
  details?: Record<string, unknown>;
  elapsedMs?: number;
}

export type ViewMessage = UserViewMessage | AssistantViewMessage | ToolViewMessage;

export type HistoryEntry = ViewMessage | (SessionDisplayRecord & { runId?: string });

export function isViewMessage(entry: { type: string }): entry is ViewMessage {
  return entry.type === 'message';
}
