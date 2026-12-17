import type { Remote } from '@mini-harness/transport/shared';
import { api, RemoteError } from '@mini-harness/transport/client';
import {
  decodeText,
  mediaType,
  textLimit,
  type previewRemote,
  type PreviewContent as RemoteContent,
} from '@mini-harness/file-preview/shared';
import type { PreviewResource } from '@mini-harness/file-preview/client';

export type PreviewContent =
  | Exclude<RemoteContent, { kind: 'bytes' }>
  | { kind: 'bytes'; data: string | Blob; mimeType: string };
type PreviewRemote = Remote.Client<typeof previewRemote>;

export const nameOf = (resource: PreviewResource) =>
  resource.kind === 'workspace'
    ? (resource.path.replace(/\/$/, '').split('/').at(-1) ?? resource.path)
    : resource.name;

function bytes(data: string) {
  return Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
}

export function blobUrl(data: string | Blob, mimeType: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([bytes(data)], { type: mimeType }));
  signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
  return url;
}

function workspaceInput(resource: Extract<PreviewResource, { kind: 'workspace' }>) {
  const { workspaceId: id, sessionId, path } = resource;
  return { id, path, ...(sessionId === undefined ? {} : { sessionId }) };
}

function originalResponse(resource: Extract<PreviewResource, { kind: 'remote' }>, signal: AbortSignal) {
  return api(resource.path, { signal });
}

async function textPrefix(resource: Extract<PreviewResource, { kind: 'remote' }>, signal: AbortSignal) {
  const response = await originalResponse(resource, signal);
  if (!response.body) throw new Error('Original file response has no body');
  const reader = response.body.getReader();
  const prefix = new Uint8Array(textLimit + 1);
  let size = 0;
  try {
    while (size < prefix.length) {
      const { done, value } = await reader.read();
      if (done) break;
      const copy = value.subarray(0, prefix.length - size);
      prefix.set(copy, size);
      size += copy.length;
    }
  } finally {
    if (!signal.aborted) await reader.cancel();
    reader.releaseLock();
  }
  return { bytes: prefix.subarray(0, Math.min(size, textLimit)), truncated: size > textLimit };
}

async function readOriginal(
  workspace: PreviewRemote | undefined,
  resource: PreviewResource,
  signal: AbortSignal,
) {
  if (resource.kind === 'memory') return resource.blob;
  if (resource.kind === 'workspace') {
    if (!workspace) throw new RemoteError('unavailable', 'Workspace file preview is unavailable', 503);
    return new Blob([bytes((await workspace.download(workspaceInput(resource), signal)).data)]);
  }
  return (await originalResponse(resource, signal)).blob();
}

export async function fetchContent(
  workspace: PreviewRemote | undefined,
  resource: PreviewResource,
  signal: AbortSignal,
): Promise<PreviewContent> {
  if (resource.kind === 'workspace') {
    if (!workspace) throw new RemoteError('unavailable', 'Workspace file preview is unavailable', 503);
    return workspace.preview(workspaceInput(resource), signal);
  }
  const mimeType = mediaType(resource.name, resource.mimeType);
  if (mimeType) {
    const blob = await readOriginal(workspace, resource, signal);
    return { kind: 'bytes', data: blob.slice(0, blob.size, mimeType), mimeType };
  }
  const { bytes, truncated } =
    resource.kind === 'remote'
      ? await textPrefix(resource, signal)
      : {
          bytes: new Uint8Array(await resource.blob.slice(0, textLimit).arrayBuffer()),
          truncated: resource.blob.size > textLimit,
        };
  const text = decodeText(bytes, truncated);
  return text === undefined ? { kind: 'binary' } : { kind: 'text', text, truncated };
}

export async function copyFileText(
  workspace: PreviewRemote | undefined,
  resource: PreviewResource,
  signal: AbortSignal,
) {
  const clipboard = navigator.clipboard;
  if (!clipboard?.write || typeof ClipboardItem === 'undefined')
    throw Object.assign(new Error('Clipboard is unavailable.'), { code: 'clipboard_unavailable' });
  // Start the write in the click handler while the browser still has user activation.
  const payload = readOriginal(workspace, resource, signal).then(async (data) => {
    signal.throwIfAborted();
    const text = decodeText(new Uint8Array(await data.arrayBuffer()));
    if (text === undefined)
      throw Object.assign(new Error('File is not UTF-8 text.'), { code: 'invalid_utf8' });
    return new Blob([text], { type: 'text/plain' });
  });
  await Promise.all([payload, clipboard.write([new ClipboardItem({ 'text/plain': payload })])]);
}

export async function downloadFile(
  workspace: PreviewRemote | undefined,
  resource: PreviewResource,
  signal: AbortSignal,
) {
  const data = await readOriginal(workspace, resource, signal);
  signal.throwIfAborted();
  const url = URL.createObjectURL(data);
  const link = document.createElement('a');
  link.href = url;
  link.download = nameOf(resource);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
