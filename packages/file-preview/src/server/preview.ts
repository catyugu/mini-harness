import type { RootedFileAccess } from '@mini-harness/file-access/api';
import { DomainError } from '@mini-harness/platform/errors';
import {
  decodeText,
  mediaType,
  textLimit,
  workspaceReadLimit,
  type PreviewContent,
} from '../shared/content.ts';

async function readPrefix(files: RootedFileAccess, path: string, limit: number, signal: AbortSignal) {
  const chunks: Uint8Array[] = [];
  let remaining = limit;
  let truncated = false;
  for await (const chunk of files.chunks(path, signal)) {
    const part = chunk.subarray(0, remaining);
    chunks.push(part);
    remaining -= part.length;
    if (part.length < chunk.length) {
      truncated = true;
      break;
    }
  }
  return { bytes: Buffer.concat(chunks), truncated };
}

export async function workspacePreview(
  files: RootedFileAccess,
  path: string,
  signal: AbortSignal,
): Promise<PreviewContent> {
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
}

export async function workspaceText(files: RootedFileAccess, path: string, signal: AbortSignal) {
  const { bytes, truncated } = await readPrefix(files, path, workspaceReadLimit, signal);
  if (truncated) throw new DomainError('invalid_input', 'File exceeds the 16 MiB copy limit.');
  const text = decodeText(bytes);
  if (text === undefined) throw new DomainError('invalid_input', 'File is not UTF-8 text.');
  return { text };
}
