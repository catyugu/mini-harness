import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { previewEndpoints } from '@mini-harness/file-preview/endpoints';
import { sessionEndpoints } from '@mini-harness/sessions/endpoints';
import type { Context } from 'mini-harness/cordis';
import { decodeText, mediaType, textLimit, type PreviewContent } from '@mini-harness/file-preview/content';
import type { PreviewResource } from '@mini-harness/client-workspaces/browser/file-preview';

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

async function readOriginal(ctx: Context, resource: PreviewResource, signal: AbortSignal) {
  if (resource.kind === 'memory') return resource.data;
  return resource.kind === 'workspace'
    ? (
        await remoteCall(
          ctx,
          previewEndpoints.download,
          { id: resource.workspaceId, path: resource.path },
          signal,
        )
      ).data
    : (
        await remoteCall(
          ctx,
          sessionEndpoints.attachment,
          { id: resource.sessionId, attachment: resource.id },
          signal,
        )
      ).data;
}

export async function fetchContent(
  ctx: Context,
  resource: PreviewResource,
  signal: AbortSignal,
): Promise<PreviewContent> {
  if (resource.kind === 'workspace')
    return remoteCall(
      ctx,
      previewEndpoints.preview,
      { id: resource.workspaceId, path: resource.path },
      signal,
    );
  const data = await readOriginal(ctx, resource, signal);
  const mimeType = mediaType(resource.name, resource.mimeType);
  if (mimeType) return { kind: 'bytes', data, mimeType };
  const raw = bytes(data);
  const truncated = raw.length > textLimit;
  const text = decodeText(raw.subarray(0, textLimit), truncated);
  return text === undefined ? { kind: 'binary' } : { kind: 'text', text, truncated };
}

export async function copyFileText(ctx: Context, resource: PreviewResource, signal: AbortSignal) {
  const clipboard = navigator.clipboard;
  if (!clipboard?.write || typeof ClipboardItem === 'undefined')
    throw Object.assign(new Error('Clipboard is unavailable.'), { code: 'clipboard_unavailable' });
  // Start the write in the click handler while the browser still has user activation.
  const payload = readOriginal(ctx, resource, signal).then((data) => {
    signal.throwIfAborted();
    const text = decodeText(bytes(data));
    if (text === undefined)
      throw Object.assign(new Error('File is not UTF-8 text.'), { code: 'invalid_utf8' });
    return new Blob([text], { type: 'text/plain' });
  });
  await Promise.all([payload, clipboard.write([new ClipboardItem({ 'text/plain': payload })])]);
}

export async function downloadFile(ctx: Context, resource: PreviewResource, signal: AbortSignal) {
  const data = await readOriginal(ctx, resource, signal);
  signal.throwIfAborted();
  const url = URL.createObjectURL(new Blob([bytes(data)], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = nameOf(resource);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
