import type { Context } from 'mini-harness/cordis';
import { fileRoute, type WorkspaceView } from '@mini-harness/workspaces/browser/route';
import { browserRequest } from '@mini-harness/ui-runtime/http';

interface FileEntry {
  name: string;
  directory: boolean;
}

export async function readDirectory(ctx: Context, scope: WorkspaceView, path: string, signal: AbortSignal) {
  const entries = await browserRequest<FileEntry[]>(
    ctx,
    fileRoute(scope, '/files/tree', { path }),
    { signal },
  );
  return entries
    .sort((a, b) => Number(b.directory) - Number(a.directory))
    .map(({ name, directory }) => ({
      name,
      directory,
      path: path === '.' ? name : path + '/' + name,
    }));
}

export type DirectoryEntry = Awaited<ReturnType<typeof readDirectory>>[number];
