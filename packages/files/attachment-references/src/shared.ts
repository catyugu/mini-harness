export const contentKey = 'attachments';
export interface StoredFile {
  readonly name: string;
  readonly mimeType: string;
  /** Opaque store ID, not a credential. */
  readonly id: string;
  readonly size: number;
}

export function storedFiles(parts: Readonly<Record<string, unknown>>): readonly StoredFile[] {
  const files = parts[contentKey];
  if (files === undefined) return [];
  if (
    !Array.isArray(files) ||
    files.some(
      (file) =>
        !file ||
        typeof file.name !== 'string' ||
        typeof file.mimeType !== 'string' ||
        typeof file.id !== 'string' ||
        !file.id ||
        !Number.isSafeInteger(file.size) ||
        file.size < 0,
    )
  )
    throw new Error('Invalid saved file metadata');
  return files;
}

export const downloadRoute = '/api/sessions/:id/attachments/:attachment';
export function attachmentUrl(sessionId: string, id: string) {
  return '/sessions/' + encodeURIComponent(sessionId) + '/attachments/' + encodeURIComponent(id);
}
