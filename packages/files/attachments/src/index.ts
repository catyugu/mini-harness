import type { Readable } from 'node:stream';
import type { SessionResource } from '@mini-harness/sessions';

/** Pass this handle to the committing record. Dispose on acceptance or discard, not on rejection. */
export interface DraftAttachment extends SessionResource, Disposable {
  readonly size: number;
  readonly imageType: string | undefined;
}

export interface Attachments {
  stage(input: AsyncIterable<Uint8Array>, size: number, signal: AbortSignal): Promise<DraftAttachment>;
  size(sessionId: string, id: string): number | undefined;
  open(sessionId: string, id: string): { body: Readable; size: number } | undefined;
  read(sessionId: string, id: string): Buffer | undefined;
  /** Only originals reachable from this session. Non-local stores return no paths. */
  paths(sessionId: string): string[];
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessAttachments: Attachments;
  }
}
