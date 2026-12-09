import { mediaType } from '../shared/content.ts';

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

declare module 'mini-harness/cordis' {
  interface Context {
    miniFilePreview: {
      open(resource: PreviewResource, owner?: string): void;
    };
  }
}

export function previewTarget(resource: PreviewResource, owner?: string) {
  if (resource.kind === 'workspace') return { kind: 'tab', owner: resource.workspaceId } as const;
  if (mediaType(resource.name, resource.mimeType)) return { kind: 'media' } as const;
  return owner ? ({ kind: 'tab', owner } as const) : ({ kind: 'dialog' } as const);
}
