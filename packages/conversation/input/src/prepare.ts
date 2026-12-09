import type { ImagePart } from '@mini-harness/llm/vocabulary';
import { attachmentId, type SessionAttachment } from '@mini-harness/sessions/persistence';
import { DomainError } from '@mini-harness/platform/errors';
import { detectImageMimeType } from '@mini-harness/platform/media';
import type { Attachment, StoredAttachment } from './message.ts';

import { attachmentLimits, imageMimeType } from './shared/attachment.ts';

export function prepareInput(text: unknown, attachments: Attachment[] = []) {
  if (typeof text !== 'string' || text.length > 200000 || (!text.trim() && !attachments?.length))
    throw new DomainError('invalid_input', 'Invalid message');
  if (!Array.isArray(attachments) || attachments.length > attachmentLimits.count)
    throw new DomainError('invalid_input', 'Attach at most eight files');
  const userText = text.trim();
  const images: ImagePart[] = [];
  const files: SessionAttachment[] = [];
  const metadata: StoredAttachment[] = [];
  let total = 0;
  for (const file of attachments) {
    if (
      !file ||
      typeof file.name !== 'string' ||
      typeof file.mimeType !== 'string' ||
      file.mimeType.length > 200 ||
      file.name.length > 200 ||
      /[\x00-\x1f]/.test(file.name) ||
      typeof file.data !== 'string' ||
      file.data.length > (attachmentLimits.fileBytes / 3) * 4 ||
      /[^A-Za-z0-9+/=]/.test(file.data)
    )
      throw new DomainError('invalid_input', 'Invalid attachment');
    const bytes = Buffer.from(file.data, 'base64');
    if (bytes.toString('base64') !== file.data)
      throw new DomainError('invalid_input', 'Invalid attachment encoding');
    total += bytes.length;
    if (total > attachmentLimits.totalBytes || bytes.length > attachmentLimits.fileBytes)
      throw new DomainError('invalid_input', 'Attachments exceed 6 MiB per file or 12 MiB per message');
    const image = detectImageMimeType(bytes);
    if (!image && imageMimeType.test(file.mimeType))
      throw new DomainError('invalid_input', 'Invalid image: ' + file.name);
    const id = attachmentId(bytes);
    files.push({ id, bytes });
    metadata.push({ name: file.name, mimeType: image ?? file.mimeType, id, size: bytes.length });
    if (image) images.push({ type: 'image', mimeType: image, data: file.data });
  }
  const index = metadata.map(({ name, id }) => '- ' + JSON.stringify(name) + ' — ' + id).join('\n');
  return {
    text: [userText, index && 'Attachments (upload order):\n' + index].filter(Boolean).join('\n\n'),
    images,
    original: { userText, attachments: metadata },
    files,
  };
}

export function attachmentLocation(directory: string) {
  return (
    'Original uploads are stored in ' +
    JSON.stringify(directory) +
    '. Each indexed hash is the filename. Use ordinary filesystem paths. Do not modify original uploads.'
  );
}
