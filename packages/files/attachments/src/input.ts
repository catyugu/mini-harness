import { HttpError } from '@mini-harness/transport';
import { imageMimeType, storedFiles } from './shared.ts';
import type { AttachmentReader } from './index.ts';

export function attachmentPrompt(files: AttachmentReader) {
  const paths = files.paths();
  if (paths.length)
    return (
      'Read-only original uploads (indexed by content ID). Copy into the workspace before editing:\n' +
      paths.map((path) => JSON.stringify(path)).join('\n')
    );
}

export function attachmentImages(
  files: AttachmentReader,
  presentation: Readonly<Record<string, unknown>>,
  signal: AbortSignal,
) {
  return storedFiles(presentation).flatMap((file) => {
    if (!imageMimeType.test(file.mimeType)) return [];
    signal.throwIfAborted();
    const bytes = files.read(file.id);
    if (!bytes) throw new HttpError('invalid_input', 'Missing image: ' + file.name);
    return [{ type: 'image' as const, mimeType: file.mimeType, data: bytes.toString('base64') }];
  });
}
