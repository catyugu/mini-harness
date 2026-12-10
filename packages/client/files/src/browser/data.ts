import type { Context } from 'mini-harness/cordis';
import type { DirectoryScope } from '@mini-harness/files/tree';
import { fileEndpoints } from '@mini-harness/files/endpoints';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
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
export interface Directory {
  path: string;
  expanded: Set<string>;
}
export interface TreeSnapshot {
  root: ResourceSnapshot<FileEntry[]>;
  branches: ReadonlyMap<string, ResourceSnapshot<FileEntry[]>>;
  expanded: ReadonlySet<string>;
}

/** The tab keeps expansion intent; this controller owns the lifetime of every directory read. */
export function createTree(
  ctx: Context,
  directories: ResourceProvider<DirectoryResource, FileEntry[]>,
  directory: Directory,
  workspaceId: string,
  signal: AbortSignal,
) {
  const read = (path: string) => {
    const source = directories.acquire({ workspaceId, path }, signal);
    source.setActive(false);
    return source;
  };
  const root = read(directory.path);
  const branches = new Map<string, ReturnType<typeof read>>();
  const listeners = new Set<() => void>();
  let active = false;
  let snapshot: TreeSnapshot = {
    root: root.getSnapshot(),
    branches: new Map(),
    expanded: directory.expanded,
  };
  function notify() {
    if (signal.aborted) return;
    snapshot = {
      root: root.getSnapshot(),
      branches: new Map([...branches].map(([path, source]) => [path, source.getSnapshot()])),
      expanded: directory.expanded,
    };
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  }
  function visible(path: string) {
    if (!active || !directory.expanded.has(path)) return false;
    const parentOf = (path: string) => {
      const slash = path.lastIndexOf('/');
      return slash < 0 ? '' : path.slice(0, slash);
    };
    for (let parent = parentOf(path); parent && parent !== directory.path; parent = parentOf(parent)) {
      if (!directory.expanded.has(parent)) return false;
    }
    return true;
  }
  function sync() {
    const shown = new Set<string>();
    function walk(entries: readonly FileEntry[]) {
      for (const entry of entries) {
        if (!entry.directory || !visible(entry.path)) continue;
        shown.add(entry.path);
        let branch = branches.get(entry.path);
        if (!branch) {
          branch = read(entry.path);
          branches.set(entry.path, branch);
          branch.subscribe(() => {
            sync();
            notify();
          });
        }
        branch.setActive(true);
        const children = branch.getSnapshot().data;
        if (children) walk(children);
      }
    }
    walk(root.getSnapshot().data ?? []);
    for (const [path, branch] of branches) if (!shown.has(path)) branch.setActive(false);
  }
  root.subscribe(() => {
    sync();
    notify();
  });
  signal.addEventListener(
    'abort',
    () => {
      listeners.clear();
    },
    { once: true },
  );
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: () =>
      directories.invalidate(
        (descriptor) =>
          descriptor.workspaceId === workspaceId &&
          (directory.path === '.' ||
            descriptor.path === directory.path ||
            descriptor.path.startsWith(directory.path + '/')),
      ),
    setActive(next: boolean) {
      if (active === next) return;
      active = next;
      root.setActive(active);
      for (const [path, branch] of branches) branch.setActive(visible(path));
      if (active) sync();
    },
    toggle(path: string, open: boolean) {
      const expanded = new Set(directory.expanded);
      if (open) expanded.add(path);
      else expanded.delete(path);
      directory.expanded = expanded;
      for (const [path, branch] of branches) branch.setActive(visible(path));
      sync();
      notify();
    },
  };
}
