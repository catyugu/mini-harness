import { attachmentId } from '@mini-harness/sessions/persistence';
import type { PreparedMessage } from '@mini-harness/input/message';
import type { NativeUserMessage } from '@mini-harness/llm/api';
import type { ViewAttachment } from './shared/message.ts';

export function originalAttachments(content: NativeUserMessage['content'], presentation: PreparedMessage) {
  const images = presentation.images ?? content.filter((part) => part.type === 'image');
  const identities = images.map(
    ({ data, mimeType }) =>
      [attachmentId(Buffer.from(data, 'base64')) + ':' + mimeType, { data, mimeType }] as const,
  );
  const byId = new Map(identities);
  const matched = new Set<string>();
  const attachments: ViewAttachment[] = presentation.attachments.map((file) => {
    const key = file.id + ':' + file.mimeType;
    const image = byId.get(key);
    if (!image) return file;
    matched.add(key);
    return { ...file, data: image.data };
  });
  for (const [key, image] of identities)
    if (!matched.has(key)) attachments.push({ ...image, name: 'Image ' + (attachments.length + 1) });
  return attachments;
}
