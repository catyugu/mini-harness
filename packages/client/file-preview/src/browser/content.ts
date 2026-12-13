import type { Remote } from '@mini-harness/transport/endpoint';
import { RemoteError } from '@mini-harness/transport/client';
import type { ClientSessions } from '@mini-harness/conversation/client';
import {
  decodeText,
  mediaType,
  textLimit,
  type previewRemote,
  type PreviewContent,
} from '@mini-harness/file-preview';
import type { PreviewResource } from '@mini-harness/file-preview';

type PreviewRemote = Remote.Client<typeof previewRemote>;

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

async function readOriginal(
  sessions: ClientSessions,
  workspace: PreviewRemote | undefined,
  resource: PreviewResource,
  signal: AbortSignal,
) {
  if (resource.kind === 'memory') return resource.data;
  if (resource.kind === 'workspace') {
    if (!workspace) throw new RemoteError('unavailable', 'Workspace file preview is unavailable', 503);
    return (await workspace.download({ id: resource.workspaceId, path: resource.path }, signal)).data;
  }
  return sessions.attachment(resource.sessionId, resource.id, signal).read();
}

export async function fetchContent(
  sessions: ClientSessions,
  workspace: PreviewRemote | undefined,
  resource: PreviewResource,
  signal: AbortSignal,
): Promise<PreviewContent> {
  if (resource.kind === 'workspace') {
    if (!workspace) throw new RemoteError('unavailable', 'Workspace file preview is unavailable', 503);
    return workspace.preview({ id: resource.workspaceId, path: resource.path }, signal);
  }
  const data = await readOriginal(sessions, workspace, resource, signal);
  const mimeType = mediaType(resource.name, resource.mimeType);
  if (mimeType) return { kind: 'bytes', data, mimeType };
  const raw = bytes(data);
  const truncated = raw.length > textLimit;
  const text = decodeText(raw.subarray(0, textLimit), truncated);
  return text === undefined ? { kind: 'binary' } : { kind: 'text', text, truncated };
}

export async function copyFileText(
  sessions: ClientSessions,
  workspace: PreviewRemote | undefined,
  resource: PreviewResource,
  signal: AbortSignal,
) {
  const clipboard = navigator.clipboard;
  if (!clipboard?.write || typeof ClipboardItem === 'undefined')
    throw Object.assign(new Error('Clipboard is unavailable.'), { code: 'clipboard_unavailable' });
  // Start the write in the click handler while the browser still has user activation.
  const payload = readOriginal(sessions, workspace, resource, signal).then((data) => {
    signal.throwIfAborted();
    const text = decodeText(bytes(data));
    if (text === undefined)
      throw Object.assign(new Error('File is not UTF-8 text.'), { code: 'invalid_utf8' });
    return new Blob([text], { type: 'text/plain' });
  });
  await Promise.all([payload, clipboard.write([new ClipboardItem({ 'text/plain': payload })])]);
}

export async function downloadFile(
  sessions: ClientSessions,
  workspace: PreviewRemote | undefined,
  resource: PreviewResource,
  signal: AbortSignal,
) {
  const data = await readOriginal(sessions, workspace, resource, signal);
  signal.throwIfAborted();
  const url = URL.createObjectURL(new Blob([bytes(data)], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = nameOf(resource);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
