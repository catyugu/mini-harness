import type { Readable } from 'node:stream';

export interface SavedFile {
  readonly id: string;
  readonly size: number;
  readonly imageType: string | undefined;
}

/** Trusted host storage. A content ID is not permission to serve the original to a caller. */
export interface Attachments {
  save(input: AsyncIterable<Uint8Array>, size: number, signal: AbortSignal): Promise<SavedFile>;
  stat(id: string): { size: number; path?: string } | undefined;
  open(id: string): { body: Readable; size: number } | undefined;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessAttachments: Attachments;
  }
}
