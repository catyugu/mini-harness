import { Fragment, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { fileRoute, useFileRead, type WorkspaceView } from '@mini-harness/workspaces/browser/file-views';
import { browserRequest } from '@mini-harness/ui-runtime/http';
import { Button, Icon, IconButton } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';

interface FileEntry {
  name: string;
  directory: boolean;
}

export async function readDirectory(ctx: Context, scope: WorkspaceView, path: string, signal?: AbortSignal) {
  const entries = await browserRequest<FileEntry[]>(
    ctx,
    fileRoute(scope, '/files/tree', { path }),
    signal ? { signal } : {},
  );
  return entries
    .sort((a, b) => Number(b.directory) - Number(a.directory))
    .map(({ name, directory }) => ({
      name,
      directory,
      path: path === '.' ? name : path + '/' + name,
    }));
}

const base = (path: string) => path.split('/').at(-1) ?? '';
const extension = (path: string) => (base(path).split('.').at(-1) ?? '').toLowerCase();
const code = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'py',
  'rs',
  'go',
  'c',
  'cpp',
  'h',
  'hpp',
  'java',
  'cs',
  'css',
  'html',
  'json',
  'yaml',
  'yml',
  'toml',
  'sh',
  'sql',
]);
const images = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);
const documents = new Set(['md', 'markdown', 'txt', 'rst', 'log']);

function fileIcon(path: string) {
  const ext = extension(path);
  return images.has(ext)
    ? 'file-image'
    : code.has(ext)
      ? 'file-code'
      : documents.has(ext)
        ? 'file-text'
        : 'file';
}

type Entry = Awaited<ReturnType<typeof readDirectory>>[number];
export function createExpansion() {
  const paths = new Set<string>();
  const events = new EventTarget();
  return {
    has: (path: string) => paths.has(path),
    subscribe(listener: () => void) {
      events.addEventListener('change', listener);
      return () => events.removeEventListener('change', listener);
    },
    set(path: string, open: boolean) {
      if (paths.has(path) === open) return;
      if (open) paths.add(path);
      else paths.delete(path);
      events.dispatchEvent(new Event('change'));
    },
  };
}

type Tree = {
  expanded: ReturnType<typeof createExpansion>;
  signal: AbortSignal;
  read(path: string, signal: AbortSignal): Promise<Entry[]>;
  preview(path: string): void;
  canPreview: boolean;
  root: readonly Entry[];
};

function TreeRows({ entries, tree }: { entries: readonly Entry[]; tree: Tree }) {
  return (
    <div className="file-tree">
      {entries.map((entry) =>
        entry.directory ? (
          <Directory key={entry.path} entry={entry} tree={tree} />
        ) : (
          <button
            key={entry.path}
            type="button"
            className="file-entry"
            title={entry.path}
            disabled={!tree.canPreview}
            onClick={() => tree.preview(entry.path)}
          >
            <Icon name={fileIcon(entry.path)} />
            <span>{entry.name}</span>
          </button>
        ),
      )}
      {!entries.length && (
        <p className="hint" role="status">
          Empty directory
        </p>
      )}
    </div>
  );
}

function Directory({ entry, tree }: { entry: Entry; tree: Tree }) {
  const open = useSyncExternalStore(tree.expanded.subscribe, () => tree.expanded.has(entry.path));
  const [branch, setBranch] = useState<{ root: readonly Entry[]; entries: Entry[] }>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open || branch?.root === tree.root) return;
    const lifetime = new AbortController();
    const signal = AbortSignal.any([tree.signal, lifetime.signal]);
    void tree
      .read(entry.path, signal)
      .then((entries) => {
        if (!signal.aborted) {
          setBranch({ root: tree.root, entries });
          setError('');
        }
      })
      .catch((error) => {
        if (!signal.aborted) setError(error instanceof Error ? error.message : String(error));
      });
    return () => lifetime.abort();
  }, [open, branch?.root, entry.path, tree.root, tree.signal, tree.read]);
  return (
    <details open={open} onToggle={({ currentTarget }) => tree.expanded.set(entry.path, currentTarget.open)}>
      <summary title={entry.path}>
        <Icon name="chevron" />
        <Icon name={open ? 'folder-open' : 'folder'} />
        <span>{entry.name}</span>
      </summary>
      {error && (
        <p className="hint" role="status">
          {error}
        </p>
      )}
      {branch && <TreeRows entries={branch.entries} tree={tree} />}
    </details>
  );
}

export function FileTree({
  ctx,
  workspaceId,
  path,
  signal,
  expanded,
  active,
  open,
}: {
  ctx: Context;
  workspaceId: string;
  path: string;
  signal: AbortSignal;
  expanded: ReturnType<typeof createExpansion>;
  active: boolean;
  open(path: string): void;
}) {
  const read = useCallback(
    (path: string, signal: AbortSignal) => readDirectory(ctx, { workspaceId }, path, signal),
    [ctx, workspaceId],
  );
  const fetch = useCallback((signal: AbortSignal) => read(path, signal), [read, path]);
  const { snapshot, refresh } = useFileRead(ctx, signal, active, fetch, workspaceId);
  const preview = ctx.get('miniFilePreview');
  const tree: Tree | undefined =
    snapshot.data !== undefined
      ? {
          expanded,
          signal,
          read,
          canPreview: Boolean(preview),
          root: snapshot.data,
          preview(path) {
            if (!signal.aborted)
              ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId, path }, 'sidebar');
          },
        }
      : undefined;
  const name = ctx.miniWorkspaces.find(workspaceId)?.name ?? 'Workspace';
  const crumbs = path === '.' ? [] : path.split('/');
  return (
    <section>
      <div className="file-toolbar">
        <nav className="file-breadcrumbs" aria-label="File path">
          <Button
            variant="quiet"
            aria-current={path === '.' ? 'location' : undefined}
            onClick={() => open('.')}
          >
            {name}
          </Button>
          {crumbs.map((crumb, index) => {
            const target = crumbs.slice(0, index + 1).join('/');
            return (
              <Fragment key={target}>
                <Icon name="chevron" />
                <Button
                  variant="quiet"
                  aria-current={index === crumbs.length - 1 ? 'location' : undefined}
                  onClick={() => open(target)}
                >
                  {crumb}
                </Button>
              </Fragment>
            );
          })}
        </nav>
        <IconButton name="refresh" label="Refresh files" onClick={refresh} />
      </div>
      <div aria-busy={snapshot.state === 'loading' || snapshot.state === 'refreshing'}>
        {snapshot.state === 'failed' && (
          <p className="hint" role="status">
            {snapshot.error}
          </p>
        )}
        {tree ? (
          <TreeRows entries={tree.root} tree={tree} />
        ) : (
          snapshot.state !== 'failed' && (
            <p className="hint" role="status">
              Loading files…
            </p>
          )
        )}
      </div>
    </section>
  );
}
