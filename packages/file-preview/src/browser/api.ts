import { mediaType } from '../shared/content.ts';

interface FileLabel {
  name: string;
  mimeType: string;
  size?: number;
}

export type PreviewResource =
  | { kind: 'workspace'; workspaceId: string; path: string }
  | ({ kind: 'attachment'; workspaceId: string; sessionId: string; id: string } & FileLabel)
  | ({
      kind: 'memory';
      workspaceId: string;
      sessionId?: string;
      key: string;
      data: string;
      signal: AbortSignal;
    } & FileLabel);

export type PreviewPlacement = 'sidebar' | 'dialog';

declare module 'mini-harness/cordis' {
  interface Context {
    miniFilePreview: {
      open(resource: PreviewResource, placement: PreviewPlacement): void;
    };
  }
  interface Events {
    'file-preview/open'(resource: PreviewResource): void;
    'file-preview/trigger'(resource: PreviewResource): { placement: PreviewPlacement; open(): void } | void;
  }
}

export function attachmentPlacement(name: string, mimeType: string): PreviewPlacement {
  return mediaType(name, mimeType) ? 'dialog' : 'sidebar';
}
