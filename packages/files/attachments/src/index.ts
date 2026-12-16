import type { Readable } from 'node:stream';

export interface AttachmentReference {
  readonly id: string;
}

/** Pass this handle to the committing record. Dispose on acceptance or discard, not on rejection. */
export interface DraftAttachment extends AttachmentReference, Disposable {
  readonly size: number;
  readonly imageType: string | undefined;
}

export interface AttachmentReader {
  size(id: string): number | undefined;
  open(id: string): { body: Readable; size: number } | undefined;
  read(id: string): Buffer | undefined;
  export(): Record<string, string>;
  /** Only committed originals owned by this scope. Non-local stores return no paths. */
  paths(): string[];
}

export interface Attachments {
  stage(input: AsyncIterable<Uint8Array>, size: number, signal: AbortSignal): Promise<DraftAttachment>;
  scoped(owner: string, committed: ReadonlySet<string>): AttachmentReader;
  retain(
    owner: string,
    refs: readonly AttachmentReference[],
    source: string,
    committed: ReadonlySet<string> | undefined,
  ): void;
  release(owners: readonly string[]): void;
  /** An undefined index means the owner's committed references could not be recovered. */
  recover(references: (owner: string) => ReadonlySet<string> | undefined): void;
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessAttachments: Attachments;
  }
}
