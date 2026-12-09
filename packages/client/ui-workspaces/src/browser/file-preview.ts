interface FileLabel {
  name: string;
  mimeType: string;
  size?: number;
}

export type PreviewResource =
  | { kind: 'workspace'; workspaceId: string; path: string }
  | ({ kind: 'attachment'; sessionId: string; id: string } & FileLabel)
  | ({
      kind: 'memory';
      key: string;
      data: string;
      signal: AbortSignal;
    } & FileLabel);

export type PreviewTarget = { kind: 'tab'; owner: string } | { kind: 'media' | 'dialog' };

export interface FilePreviewPort {
  target(resource: PreviewResource, owner?: string): PreviewTarget;
  open(resource: PreviewResource, owner?: string): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniFilePreview: FilePreviewPort;
  }
}
