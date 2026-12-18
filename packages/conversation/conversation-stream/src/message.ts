import type { NativeAssistantMessage } from '@mini-harness/llm';
import type { ViewMessage } from './index.ts';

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
