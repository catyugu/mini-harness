import css from './style.module.css';
import { Fragment, type ComponentType, type ReactNode } from 'react';
import type { Context } from '@catyugu/mini-harness/cordis';
import { Button, FileTypeIcon, Icon } from '@mini-harness/ui-primitives';
import type { FactoryComponentPropsOf, PropsLocale, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { FileEntry, DirectorySnapshot } from './data.ts';

interface DirectoryProps extends DirectorySnapshot {
  path: string;
  preview(path: string): void;
  canPreview: boolean;
  toggle(path: string, open: boolean): void;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotFactoryMap {
    'files.tree': {
      scope: 'root';
      locale: 'files';
      props: DirectoryProps;
      slots: { accessory: { scope: 'root'; props: { entry: FileEntry } } };
    };
  }
}

interface DirectoryRowsProps extends DirectoryProps, PropsLocale<'files'> {
  Accessory: ComponentType<{ entry: FileEntry }>;
}

function EmptyAccessory() {
  return null;
}

function DirectoryRows({
  t,
  text,
  formatError,
  Accessory,
  path,
  listings,
  expanded,
  preview,
  canPreview,
  toggle,
}: DirectoryRowsProps): ReactNode {
  const { data, error, pending } = listings.get(path) ?? { pending: true };
  return (
    <div className={css['file-tree']!} aria-busy={pending || undefined}>
      {error !== undefined && <p role="status">{formatError(error)}</p>}
      {!data && error === undefined && <p role="status">{t('loadingFiles')}</p>}
      {data?.map((entry) => {
        const open = expanded.has(entry.path);
        const folderKind = open ? 'folder-open' : 'folder';
        return (
          <Fragment key={entry.path}>
            <div className={css['file-row']!}>
              <button
                type="button"
                className={css['file-entry']!}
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
              <DirectoryRows
                listings={listings}
                t={t}
                text={text}
                formatError={formatError}
                path={entry.path}
                expanded={expanded}
                preview={preview}
                canPreview={canPreview}
                toggle={toggle}
                Accessory={Accessory}
              />
            )}
          </Fragment>
        );
      })}
      {data?.length === 0 && <p role="status">{t('empty')}</p>}
    </div>
  );
}

export function registerDirectoryRows(ctx: Context) {
  ctx.miniSlots.registerFactory(
    { name: 'files.tree', scope: 'root', slots: { accessory: { scope: 'root' } }, locale: 'files' },
    function FileTreeView({
      useFactorySlot,
      ...props
    }: FactoryComponentPropsOf<'files.tree'> & PropsLocale<'files'>) {
      const Accessory = useFactorySlot('accessory', EmptyAccessory);
      return <DirectoryRows {...props} Accessory={Accessory} />;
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
      <div className={css['file-toolbar']!}>
        <nav className={css['file-breadcrumbs']!} aria-label={t('filePath')}>
          <Button
            variant="ghost"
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
                  variant="ghost"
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
