import { extension } from '@mini-harness/workspaces';
import type { Static } from '@mini-harness/transport/endpoint';
import type { PreviewContentSchema } from './endpoints.ts';

export type PreviewContent = Static<typeof PreviewContentSchema>;

export const textLimit = 512 * 1024;
export const workspaceReadLimit = 16 * 1024 * 1024;
export const imageMime = /^image\/(?:png|jpeg|gif|webp|avif)$/;
export const videoMime = /^video\/(?:mp4|webm|ogg|quicktime|x-m4v)$/;
const mediaByExtension: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
};

export function mediaType(name: string, mimeType = '') {
  const type = mimeType.toLowerCase();
  if (imageMime.test(type) || videoMime.test(type)) return type;
  return Object.hasOwn(mediaByExtension, extension(name)) ? mediaByExtension[extension(name)] : undefined;
}

export function decodeText(bytes: Uint8Array, truncated = false) {
  if (bytes.includes(0)) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: truncated });
  } catch {
    return undefined;
  }
}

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

export interface FilePreviewPort {
  target(resource: PreviewResource, owner?: string): PreviewTarget;
  open(resource: PreviewResource, owner?: string): void;
}

declare module '@mini-harness/cordis' {
  interface Context {
    miniFilePreview: FilePreviewPort;
  }
}
