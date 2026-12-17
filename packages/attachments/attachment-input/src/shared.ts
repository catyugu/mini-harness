import type { StoredFile } from '@mini-harness/attachment-references/shared';

export interface DraftFile {
  readonly itemId: string;
  readonly file: StoredFile;
}

export const draftBase = '/attachment-drafts';
export function draftRoute(id: string, item?: string) {
  return draftBase + '/' + id + (item === undefined ? '' : '/' + item);
}
