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
/** The tab payload owns its expansion snapshot and commands for the tab's lifetime. */
export function createDirectory(ctx: Context, path: string) {
  let expanded: ReadonlySet<string> = new Set();
  const { subscribe, notify } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  return {
    path,
    getSnapshot: () => expanded,
    subscribe,
    toggle(path: string, open: boolean) {
      if (expanded.has(path) === open) return;
      const next = new Set(expanded);
      if (open) next.add(path);
      else next.delete(path);
      expanded = next;
      notify();
    },
  };
}
export type Directory = ReturnType<typeof createDirectory>;
