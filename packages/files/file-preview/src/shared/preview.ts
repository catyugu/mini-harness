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
      /** Stable unique identity assigned by the content owner. */
      key: string;
      data: string;
      signal: AbortSignal;
    } & FileLabel);

export type PreviewTarget = { kind: 'tab'; owner: string } | { kind: 'media' | 'dialog' };

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    miniFilePreview: {
      target(resource: PreviewResource, owner?: string): PreviewTarget;
      open(resource: PreviewResource, owner?: string): void;
    };
  }
}
