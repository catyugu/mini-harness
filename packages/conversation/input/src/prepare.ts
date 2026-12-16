import { DomainError } from '@mini-harness/platform/errors';
import type { InputPart, PreparedMessage } from './index.ts';

export function prepareInput(text: unknown, parts: readonly InputPart[] = []) {
  if (typeof text !== 'string' || text.length > 200000)
    throw new DomainError('invalid_input', 'Invalid message');
  const userText = text.trim();
  const content = [userText];
  const data = new Map<string, unknown>();
  let imageCount = 0;
  let label: string | undefined;
  for (const part of parts) {
    if (part.imageCount !== undefined && (!Number.isSafeInteger(part.imageCount) || part.imageCount < 0))
      throw new DomainError('invalid_input', 'Invalid input image count');
    if (
      !/^[a-z][a-z0-9.-]*$/.test(part.key) ||
      ['label', 'userText'].includes(part.key) ||
      data.has(part.key)
    )
      throw new DomainError('invalid_input', 'Invalid message contribution');
    data.set(part.key, part.data);
    if (part.text) content.push(part.text);
    imageCount += part.imageCount ?? 0;
    label ??= part.label;
  }
  const prompt = content.filter(Boolean).join('\n\n');
  if (!prompt && !imageCount) throw new DomainError('invalid_input', 'Invalid message');
  const original: PreparedMessage = { userText, ...(label ? { label } : {}), ...Object.fromEntries(data) };
  return { text: prompt, imageCount, original };
}
