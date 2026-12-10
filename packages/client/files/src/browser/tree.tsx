import { Fragment } from 'react';
import { Button, Icon, IconButton } from '@mini-harness/ui-components';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { FileEntry, TreeSnapshot } from './data.ts';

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
  if (images.has(ext)) return 'file-image';
  if (code.has(ext)) return 'file-code';
  if (documents.has(ext)) return 'file-text';
  return 'file';
}

interface TreeProps {
  tree: TreeSnapshot;
  preview(path: string): void;
  canPreview: boolean;
  toggle(path: string, open: boolean): void;
  t: TranslateNS<'files'>;
  formatError(error: unknown): string;
}

function TreeRows({ entries, ...props }: TreeProps & { entries: readonly FileEntry[] }) {
  const { tree, preview, canPreview, toggle, t, formatError } = props;
  return (
    <div className="file-tree">
      {entries.map((entry) => {
        if (!entry.directory)
          return (
            <button
              key={entry.path}
              type="button"
              className="file-entry"
              title={entry.path}
              disabled={!canPreview}
              onClick={() => preview(entry.path)}
            >
              <Icon name={fileIcon(entry.path)} />
              <span>{entry.name}</span>
            </button>
          );
        const open = tree.expanded.has(entry.path);
        const branch = tree.branches.get(entry.path);
        return (
          <details
            key={entry.path}
            open={open}
            onToggle={({ currentTarget }) => {
              if (currentTarget.open !== open) toggle(entry.path, currentTarget.open);
            }}
          >
            <summary title={entry.path}>
              <Icon name="chevron" />
              <Icon name={open ? 'folder-open' : 'folder'} />
              <span>{entry.name}</span>
            </summary>
            {branch?.error !== undefined && (
              <p className="hint" role="status">
                {formatError(branch.error)}
              </p>
            )}
            {branch?.data && <TreeRows entries={branch.data} {...props} />}
          </details>
        );
      })}
      {!entries.length && (
        <p className="hint" role="status">
          {t('empty')}
        </p>
      )}
    </div>
  );
}

export function FileTree({
  path,
  name,
  open,
  refresh,
  ...props
}: TreeProps & {
  path: string;
  name: string;
  open(path: string): void;
  refresh(): void;
}) {
  const { tree, t, formatError } = props;
  const crumbs = path === '.' ? [] : path.split('/');
  const emptyMessage = tree.root.error === undefined ? t('loadingFiles') : formatError(tree.root.error);
  return (
    <section>
      <div className="file-toolbar">
        <nav className="file-breadcrumbs" aria-label={t('filePath')}>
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
        <IconButton name="refresh" label={t('refreshFiles')} onClick={refresh} />
      </div>
      <div aria-busy={tree.root.pending || undefined}>
        {tree.root.data ? (
          <TreeRows entries={tree.root.data} {...props} />
        ) : (
          <p className="hint" role="status">
            {emptyMessage}
          </p>
        )}
      </div>
    </section>
  );
}
