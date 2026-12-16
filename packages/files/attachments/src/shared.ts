export const contentKey = 'attachments';
export { imageMimeType } from '@mini-harness/platform/media';
export interface StoredFile {
  readonly name: string;
  readonly mimeType: string;
  /** SHA-256 of the original content, not a credential. */
  readonly id: string;
  readonly size: number;
}

export interface Receipt {
  readonly itemId: string;
  readonly receipt: string;
  readonly file: StoredFile;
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
        !/^[0-9a-f]{64}$/.test(file.id) ||
        !Number.isSafeInteger(file.size) ||
        file.size < 0,
    )
  )
    throw new Error('Invalid saved file metadata');
  return files;
}

export function manifest(receipts: readonly Receipt[]) {
  return JSON.stringify(receipts.map((item) => item.receipt));
}

export const downloadRoute = '/api/sessions/:id/attachments/:attachment';
export function attachmentUrl(sessionId: string, id: string) {
  return '/sessions/' + encodeURIComponent(sessionId) + '/attachments/' + encodeURIComponent(id);
}
export const draftBase = '/attachment-drafts';
export function draftRoute(id: string, item?: string) {
  return draftBase + '/' + id + (item === undefined ? '' : '/' + item);
}
