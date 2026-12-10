import type { Context } from 'mini-harness/cordis';
import type { DirectoryScope } from '@mini-harness/files/tree';
import { fileEndpoints } from '@mini-harness/files/endpoints';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createNotifier } from '@mini-harness/ui-runtime/observable';

export async function readDirectory(ctx: Context, scope: DirectoryScope, path: string, signal: AbortSignal) {
  const entries = await remoteCall(
    ctx,
    fileEndpoints.tree,
    {
      id: scope.workspaceId,
      ...(scope.sessionId === undefined ? {} : { sessionId: scope.sessionId }),
      path,
    },
    signal,
  );
  return entries
    .sort((a, b) => Number(b.directory) - Number(a.directory))
    .map(({ name, directory }) => ({
      name,
      directory,
      path: path === '.' ? name : path + '/' + name,
    }));
}
export type FileEntry = Awaited<ReturnType<typeof readDirectory>>[number];
export interface DirectoryResource {
  workspaceId: string;
  path: string;
}
export interface Directory {
  path: string;
  expanded: Set<string>;
}
/** Expansion intent belongs to the tab; directory data remains in the resource provider. */
export function createExpansion(ctx: Context, directory: Directory, signal: AbortSignal) {
  const { subscribe, notify } = createNotifier(signal, (error) => ctx.logger.error(error));
  return {
    getSnapshot: () => directory.expanded,
    subscribe,
    toggle(path: string, open: boolean) {
      if (signal.aborted) return;
      const expanded = new Set(directory.expanded);
      if (open) expanded.add(path);
      else expanded.delete(path);
      directory.expanded = expanded;
      notify();
    },
  };
}
