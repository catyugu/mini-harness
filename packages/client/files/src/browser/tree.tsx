import { Fragment, type ComponentType, type ReactNode } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { ResourceProvider } from '@mini-harness/ui-runtime/resource';
import { Button, FileTypeIcon, Icon, IconButton } from '@mini-harness/ui-components';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { FileEntry, DirectoryResource } from './data.ts';

interface DirectoryProps extends DirectoryResource {
  active: boolean;
  signal: AbortSignal;
  expanded: ReadonlySet<string>;
  preview(path: string): void;
  canPreview: boolean;
  toggle(path: string, open: boolean): void;
}

export function bindDirectoryRows(
  ctx: Context,
  directories: ResourceProvider<DirectoryResource, FileEntry[]>,
) {
  const Rows: ComponentType<DirectoryProps> = ctx.miniSlots.bind(
    (owner: DirectoryProps) => {
      const resource = directories.acquire(
        { workspaceId: owner.workspaceId, path: owner.path },
        owner.signal,
      );
      resource.setActive(owner.active);
      return { hooks: { entries: resource } };
    },
    function DirectoryRows({ useEntries, t, formatError, ...owner }) {
      const { data, error, pending } = useEntries((value) => value);
      const { expanded, preview, canPreview, toggle } = owner;
      return (
        <div className="file-tree" aria-busy={pending || undefined}>
          {error !== undefined && (
            <p className="hint" role="status">
              {formatError(error)}
            </p>
          )}
          {!data && error === undefined && (
            <p className="hint" role="status">
              {t('loadingFiles')}
            </p>
          )}
          {data?.map((entry) => {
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
                  <FileTypeIcon path={entry.path} size={15} />
                  <span>{entry.name}</span>
                </button>
              );
            const open = expanded.has(entry.path);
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
                  <FileTypeIcon path={entry.path} kind={open ? 'folder-open' : 'folder'} size={15} />
                  <span>{entry.name}</span>
                </summary>
                {open && <Rows {...owner} path={entry.path} />}
              </details>
            );
          })}
          {data?.length === 0 && (
            <p className="hint" role="status">
              {t('empty')}
            </p>
          )}
        </div>
      );
    },
    'files',
  );
  return Rows;
}

export function FileTree({
  path,
  name,
  open,
  refresh,
  children,
  t,
}: {
  path: string;
  name: string;
  open(path: string): void;
  refresh(): void;
  children: ReactNode;
  t: TranslateNS<'files'>;
}) {
  const crumbs = path === '.' ? [] : path.split('/');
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
      {children}
    </section>
  );
}
