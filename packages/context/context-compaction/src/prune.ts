import type { NativeMessage } from '@mini-harness/llm';
import type { ContextReplacement, SessionContext } from '@mini-harness/model-context';

const toolLimit = 8000;

/** Offsets count UTF-16 units of original text, never the continuation marker. */
export function textPage(text: string, offset: number, limit: number) {
  const next = (end: number) => '\n[Continue with offset ' + end + ']';
  let end = Math.min(text.length, offset + Math.min(limit, toolLimit));
  if (end === text.length) return text.slice(offset);
  end = Math.min(end, offset + toolLimit - next(end).length);
  if (text.codePointAt(end - 1)! > 0xffff) end--;
  return text.slice(offset, end) + next(end);
}

function reference(id: string, label: string) {
  return '[' + label + '. Use read_context with entry "' + id + '" to retrieve the original.]';
}

function excerpt(text: string, limit: number) {
  if (text.length <= limit) return text;
  const head = Math.floor(limit / 2);
  const tail = limit - head - 3;
  return tail > 0 ? text.slice(0, head) + '…\n' + text.slice(-tail) : text.slice(0, limit);
}

/** Bound text per tool result, retaining the positions of original image parts. */
export function prune({ entries }: SessionContext): ContextReplacement[] {
  return entries
    .flatMap(({ message, entryId }, start) => {
      if (message.role !== 'toolResult') return [];
      const texts = message.content.filter((part) => part.type === 'text');
      if (texts.reduce((sum, part) => sum + part.text.length, 0) <= toolLimit) return [];
      const note = '\n' + reference(entryId, 'Tool output shortened');
      const limit = Math.floor((toolLimit - note.length) / texts.length);
      let annotated = false;
      const content = message.content.map((part) => {
        if (part.type !== 'text') return part;
        const text = excerpt(part.text, limit);
        if (annotated || text === part.text) return { ...part, text };
        annotated = true;
        return { ...part, text: text + note };
      });
      return [
        {
          start,
          deleteCount: 1,
          preserveSource: true,
          insert: [{ ...message, content }],
        } satisfies ContextReplacement,
      ];
    })
    .reverse();
}

/** Preserve original part positions so read_context can restore the image. */
export function offloadMessage(message: NativeMessage, id: string): NativeMessage {
  if (message.role === 'assistant') return message;
  const parts = message.content;
  const content = parts.map((part, index) =>
    part.type === 'image'
      ? { type: 'text' as const, text: reference(id, 'Image ' + (index + 1) + ' offloaded') }
      : part,
  );
  return content.every((part, index) => part === parts[index]) ? message : { ...message, content };
}

/** Offload historical images before the first unconsumed user input. */
export function offloadImages({ entries }: SessionContext, before: number): ContextReplacement[] {
  const result: ContextReplacement[] = [];
  for (const [start, { message, entryId }] of entries.entries()) {
    if (start >= before) break;
    const replacement = offloadMessage(message, entryId);
    if (replacement === message) continue;
    result.push({ start, deleteCount: 1, preserveSource: true, insert: [replacement] });
  }
  return result.reverse();
}
