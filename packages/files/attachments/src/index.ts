import type { Readable } from 'node:stream';

/** Temporary bytes. Publish before recording the ID; disposing never removes a published object. */
export interface StagedFile extends Disposable {
  readonly id: string;
  readonly size: number;
  readonly imageType: string | undefined;
  publish(): void;
}

/** Trusted host storage. A content ID is not permission to serve the original to a caller. */
export interface Attachments {
  stage(input: AsyncIterable<Uint8Array>, size: number, signal: AbortSignal): Promise<StagedFile>;
  stat(id: string): { size: number; path?: string } | undefined;
  open(id: string): { body: Readable; size: number } | undefined;
  read(id: string): Buffer | undefined;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessAttachments: Attachments;
  }
}
