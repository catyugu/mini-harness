import type { Context } from '@catyugu/mini-harness/cordis';
import type { DirectoryScope } from '@mini-harness/files/tree';
import { fileEndpoints } from '@mini-harness/files/endpoints';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { ResourceProvider, ResourceSnapshot } from '@mini-harness/ui-runtime/resource';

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
export interface DirectorySnapshot {
  expanded: ReadonlySet<string>;
  listings: ReadonlyMap<string, ResourceSnapshot<FileEntry[]>>;
}

/** The tab owns expansion; active readers retain only visible directory listings. */
export function createDirectory(
  ctx: Context,
  workspaceId: string,
  path: string,
  directories: ResourceProvider<DirectoryResource, FileEntry[]>,
) {
  let snapshot: DirectorySnapshot = { expanded: new Set(), listings: new Map() };
  const { subscribe, notify } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const listings = new Map<string, { source: Observable<ResourceSnapshot<FileEntry[]>>; stop(): void }>();
  let readers = 0;
  function publish() {
    snapshot = {
      ...snapshot,
      listings: new Map([...listings].map(([path, { source }]) => [path, source.getSnapshot()])),
    };
    notify();
  }
  function sync() {
    const shown = new Set([path]);
    for (const expanded of snapshot.expanded) {
      let parent = expanded.includes('/') ? expanded.slice(0, expanded.lastIndexOf('/')) : '.';
      while (parent !== path && snapshot.expanded.has(parent))
        parent = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/')) : '.';
      if (parent === path) shown.add(expanded);
    }
    for (const [path, listing] of listings)
      if (!shown.has(path)) {
        listing.stop();
        listings.delete(path);
      }
    for (const path of shown) {
      if (listings.has(path)) continue;
      const source = directories.source({ workspaceId, path });
      const stop = source.subscribe(publish);
      listings.set(path, { source, stop });
    }
    publish();
  }
  return {
    path,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      const stop = subscribe(listener);
      if (++readers === 1) sync();
      return () => {
        stop();
        if (--readers) return;
        for (const listing of listings.values()) listing.stop();
        listings.clear();
        publish();
      };
    },
    toggle(path: string, open: boolean) {
      if (snapshot.expanded.has(path) === open) return;
      const expanded = new Set(snapshot.expanded);
      if (open) expanded.add(path);
      else expanded.delete(path);
      snapshot = { ...snapshot, expanded };
      if (readers) sync();
      else notify();
    },
  };
}
export type Directory = ReturnType<typeof createDirectory>;
