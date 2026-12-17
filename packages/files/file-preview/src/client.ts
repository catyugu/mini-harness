import type { Context } from '@mini-harness/cordis';
import type { WorkspaceFilePath, WorkspaceFileScope } from '@mini-harness/workspace-links/shared';
import { observeOpener } from '@mini-harness/workspace-links/client';

export const previewSource = (ctx: Context) => observeOpener(ctx, 'miniFilePreview');

export function openWorkspaceFile(ctx: Context, path: string, scope: WorkspaceFileScope, owner?: string) {
  const preview = ctx.get('miniFilePreview');
  if (!preview) return false;
  preview.open({ kind: 'workspace', ...scope, path }, owner);
  return true;
}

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
