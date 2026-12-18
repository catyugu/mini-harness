/** Normalize a slash-separated relative path without consulting the filesystem. */
export function normalizeWorkspacePath(path: string): string {
  if (path.startsWith('/')) throw new Error('Expected a workspace-relative path');
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/') || '.';
}

/** Stored resource paths must already be canonical. */
export function isCanonicalWorkspacePath(path: unknown): path is string {
  return typeof path === 'string' && !path.startsWith('/') && normalizeWorkspacePath(path) === path;
}

/** A path is interpreted against the same workspace and optional session on every hop. */
export interface WorkspaceFile {
  workspaceId: string;
  sessionId?: string | undefined;
  path: string;
}

/** Stable across reloads; an unscoped workspace file keeps its published preview tab key. */
export function workspaceFileKey({ workspaceId, sessionId, path }: WorkspaceFile) {
  return JSON.stringify(['workspace', workspaceId, path, ...(sessionId === undefined ? [] : [sessionId])]);
}

/** Route inputs omit the optional session only when the path was originally unscoped. */
export function workspaceFileInput({ workspaceId: id, sessionId, path }: WorkspaceFile) {
  return { id, path, ...(sessionId === undefined ? {} : { sessionId }) };
}
