import { Fragment, type ComponentType, type ReactNode } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { ResourceProvider } from '@mini-harness/ui-runtime/resource';
import { Button, FileTypeIcon, Icon } from '@mini-harness/ui-primitives';
import type { FactoryComponentPropsOf, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { FileEntry, DirectoryResource } from './data.ts';

interface DirectoryProps extends DirectoryResource {
  active: boolean;
  expanded: ReadonlySet<string>;
  preview(path: string): void;
  canPreview: boolean;
  toggle(path: string, open: boolean): void;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotFactoryMap {
    'files.tree': { props: DirectoryProps; slots: { accessory: { entry: FileEntry } } };
  }
}

interface DirectoryRowsProps extends DirectoryProps {
  signal: AbortSignal;
  Accessory: ComponentType<{ entry: FileEntry }>;
}

function EmptyAccessory() {
  return null;
}

export function registerDirectoryRows(
  ctx: Context,
  directories: ResourceProvider<DirectoryResource, FileEntry[]>,
) {
  const Rows = ctx.miniSlots.bind(
    (owner: DirectoryRowsProps) => {
      const resource = directories.acquire(
        { workspaceId: owner.workspaceId, path: owner.path },
        owner.signal,
      );
      resource.setActive(owner.active);
      return { hooks: { entries: resource } };
    },
    function DirectoryRows({
      useEntries,
      t,
      formatError,
      Accessory,
      signal,
      workspaceId,
      active,
      expanded,
      preview,
      canPreview,
      toggle,
    }): ReactNode {
      const { data, error, pending } = useEntries((value) => value);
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
            const open = expanded.has(entry.path);
            const folderKind = open ? 'folder-open' : 'folder';
            return (
              <Fragment key={entry.path}>
                <div className="file-row">
                  <button
                    type="button"
                    className="file-entry"
                    title={entry.path}
                    aria-expanded={entry.directory ? open : undefined}
                    disabled={!entry.directory && !canPreview}
                    onClick={() => (entry.directory ? toggle(entry.path, !open) : preview(entry.path))}
                  >
                    {entry.directory && <Icon name="chevron" />}
                    <FileTypeIcon path={entry.path} kind={entry.directory ? folderKind : 'file'} size={15} />
                    <span>{entry.name}</span>
                  </button>
                  <Accessory entry={entry} />
                </div>
                {entry.directory && open && (
                  <Rows
                    workspaceId={workspaceId}
                    path={entry.path}
                    active={active}
                    expanded={expanded}
                    preview={preview}
                    canPreview={canPreview}
                    toggle={toggle}
                    signal={signal}
                    Accessory={Accessory}
                  />
                )}
              </Fragment>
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
  ctx.miniSlots.registerFactory(
    'files.tree',
    function FileTreeView({ useFactorySlot, ...owner }: FactoryComponentPropsOf<'files.tree'>) {
      const Accessory = useFactorySlot('accessory', EmptyAccessory);
      return <Rows {...owner} Accessory={Accessory} />;
    },
  );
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
        <Button icon="refresh" label={t('refreshFiles')} onClick={refresh} />
      </div>
      {children}
    </section>
  );
}
