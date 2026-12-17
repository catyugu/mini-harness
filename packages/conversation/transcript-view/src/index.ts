import type { SessionDisplayRecord } from '@mini-harness/record-presentation';
import type { MessageOrigin } from '@mini-harness/input/shared';
import type { NativeAssistantMessage, NativeContent } from '@mini-harness/llm';

export type MessageContent = readonly NativeContent[];

interface MessageFields {
  type: 'message';
  id: string;
  parentId: string | null;
  timestamp: number;
}

interface UserViewMessage extends MessageFields {
  role: 'user';
  runId: string;
  text: string;
  parts: Readonly<Record<string, unknown>>;
  messageId?: string;
  origin: MessageOrigin;
}

interface AssistantViewMessage extends MessageFields {
  role: 'assistant';
  runId: string;
  content: NativeAssistantMessage['content'];
}

export type ViewMessage = UserViewMessage | AssistantViewMessage;

export type HistoryEntry =
  | ViewMessage
  | (SessionDisplayRecord & { runId?: string })
  | { type: 'continuation'; id: string; runId: string };

/** Preserve adjacent text fragments and paragraph boundaries between distinct blocks. */
export function assistantTextParts(content: NativeAssistantMessage['content']) {
  const parts: { index: number; text: string }[] = [];
  let adjacent = false;
  for (const [index, block] of content.entries()) {
    if (block.type !== 'text' || !block.text) {
      adjacent = false;
      continue;
    }
    const previous = parts.at(-1);
    if (adjacent && previous) previous.text += block.text;
    else parts.push({ index, text: block.text });
    adjacent = true;
  }
  return parts;
}

export function deliveredAnswer(content: NativeAssistantMessage['content']): string | undefined {
  if (content.some((part) => part.type === 'toolCall')) return;
  return (
    assistantTextParts(content)
      .map(({ text }) => text)
      .join('\n\n') || undefined
  );
}

export function isViewMessage(entry: { type: string }): entry is ViewMessage {
  return entry.type === 'message';
}
