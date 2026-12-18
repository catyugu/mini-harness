import type { RoutePort } from '@mini-harness/transport';
import type { WorkspacePort } from '@mini-harness/workspaces';
import { previewRemote } from '../shared/endpoints.ts';
import type { FileView } from '@mini-harness/file-access';
import { DomainError } from '@mini-harness/operation-error';
import {
  decodeText,
  mediaType,
  textLimit,
  workspaceReadLimit,
  type PreviewContent,
} from '../shared/content.ts';

async function readPrefix(files: FileView, path: string, limit: number, signal: AbortSignal) {
  const chunks: Uint8Array[] = [];
  let remaining = limit;
  for await (const chunk of files.chunks(path, signal)) {
    chunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
    remaining -= chunk.length;
    if (remaining < 0) break;
  }
  return { bytes: Buffer.concat(chunks), truncated: remaining < 0 };
}

export function mountPreviews(routes: Pick<RoutePort, 'expose'>, workspaces: Pick<WorkspacePort, 'files'>) {
  routes.expose(previewRemote, {
    async preview({ id, sessionId, path = '.' }, { signal }): Promise<PreviewContent> {
      const { files } = await workspaces.files(id, sessionId ?? null, signal);
      const info = await files.stat(path);
      if (info.isDirectory()) return { kind: 'directory' };
      const mimeType = mediaType(path);
      const limit = mimeType ? workspaceReadLimit : textLimit;
      const { bytes, truncated } = await readPrefix(files, path, limit, signal);
      if (mimeType) {
        if (truncated || (info.size ?? bytes.length) > limit) return { kind: 'binary' };
        return { kind: 'bytes', mimeType, data: bytes.toString('base64') };
      }
      const text = decodeText(bytes, truncated);
      return text === undefined ? { kind: 'binary' } : { kind: 'text', text, truncated };
    },
    async download({ id, sessionId, path = '.' }, { signal }) {
      const { files } = await workspaces.files(id, sessionId ?? null, signal);
      const { bytes, truncated } = await readPrefix(files, path, workspaceReadLimit, signal);
      if (truncated) throw new DomainError('invalid_input', 'File exceeds the 16 MiB read limit.');
      return { data: bytes.toString('base64') };
    },
  });
}
