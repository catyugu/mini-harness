import type { WorkspaceFilePath } from '@mini-harness/workspaces/shared';
interface FileLabel {
  name: string;
  mimeType: string;
  size?: number;
}

export type PreviewResource =
  | ({ kind: 'workspace' } & WorkspaceFilePath)
  | ({ kind: 'remote'; path: string } & FileLabel)
  | ({
      kind: 'memory';
      /** Stable unique identity assigned by the content owner. */
      key: string;
      blob: Blob;
      signal: AbortSignal;
    } & FileLabel);

export type PreviewTarget = { kind: 'tab'; owner: string } | { kind: 'media' | 'dialog' };

export interface FilePreviewPort {
  target(resource: PreviewResource, owner?: string): PreviewTarget;
  open(resource: PreviewResource, owner?: string): void;
}

declare module '@mini-harness/cordis' {
  interface Context {
    miniFilePreview: FilePreviewPort;
  }
}
