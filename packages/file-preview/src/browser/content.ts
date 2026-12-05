import { fileRoute, type WorkspaceView } from '@mini-harness/workspaces/browser/file-views';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import { decodeText, mediaType, textLimit, type PreviewContent } from '../shared/content.ts';
import type { PreviewResource } from './api.ts';

export const nameOf = (resource: PreviewResource) =>
  resource.kind === 'workspace'
    ? (resource.path.replace(/\/$/, '').split('/').at(-1) ?? resource.path)
    : resource.name;

function bytes(data: string) {
  return Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
}

export function blobUrl(data: string, mimeType: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(new Blob([bytes(data)], { type: mimeType }));
  signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
  return url;
}

type TextPreview = Extract<PreviewContent, { kind: 'text' }>;
type BrowserTextPreview = TextPreview & { readText(): Promise<string> };
type BrowserPreview = Exclude<PreviewContent, TextPreview> | BrowserTextPreview;

export async function fetchContent(
  ctx: Context,
  resource: PreviewResource,
  scope: WorkspaceView,
  signal: AbortSignal,
): Promise<BrowserPreview> {
  if (resource.kind === 'workspace') {
    const query = { path: resource.path };
    const preview = await browserRequest<PreviewContent>(ctx, fileRoute(scope, '/files/preview', query), {
      signal,
    });
    if (preview.kind !== 'text') return preview;
    return {
      ...preview,
      async readText() {
        return (
          await browserRequest<{ text: string }>(ctx, fileRoute(scope, '/files/text', query), { signal })
        ).text;
      },
    };
  }
  const data =
    resource.kind === 'memory'
      ? resource.data
      : (
          await browserRequest<{ data: string }>(
            ctx,
            `/sessions/${encodeURIComponent(resource.sessionId)}/attachments/${encodeURIComponent(resource.id)}`,
            { signal },
          )
        ).data;
  const mimeType = mediaType(resource.name, resource.mimeType);
  if (mimeType) return { kind: 'bytes', data, mimeType };
  const raw = bytes(data);
  const truncated = raw.length > textLimit;
  const text = decodeText(raw.subarray(0, textLimit), truncated);
  if (text === undefined) return { kind: 'binary' };
  return {
    kind: 'text',
    text,
    truncated,
    async readText() {
      const full = decodeText(raw);
      if (full === undefined) throw new Error('File is not UTF-8 text.');
      return full;
    },
  };
}

export async function copyFileText(preview: BrowserTextPreview) {
  const clipboard = navigator.clipboard;
  if (!clipboard) throw new Error('Clipboard is unavailable.');
  if (!preview.truncated) return clipboard.writeText(preview.text);
  // Start the write in the click handler while the browser still has user activation.
  const data = preview.readText().then((text) => new Blob([text], { type: 'text/plain' }));
  await Promise.all([data, clipboard.write([new ClipboardItem({ 'text/plain': data })])]);
}
