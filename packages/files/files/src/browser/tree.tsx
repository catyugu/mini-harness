import css from './style.module.css';
import { Fragment, type ReactNode } from 'react';
import type { Context } from '@mini-harness/cordis';
import { surfaceStyles, Button, FileTypeIcon, Icon } from '@mini-harness/ui-primitives';
import type { FactoryComponentPropsOf, PropsLocale, TranslateNS } from '@mini-harness/ui-slots';

function status(message: string) {
  return (
    <p className={surfaceStyles.status} role="status">
      {message}
    </p>
  );
}

function EmptyAccessory() {
  return null;
}

export function registerDirectoryRows(ctx: Context) {
  ctx.miniSlots.registerFactory(
    { name: 'files.tree', scope: 'root', slots: { accessory: { scope: 'root' } }, locale: 'files' },
    function FileTreeView({
      useFactorySlot,
      t,
      formatError,
      path,
      listings,
      expanded,
      preview,
      canPreview,
      toggle,
    }: FactoryComponentPropsOf<'files.tree'> & PropsLocale<'files'>) {
      const Accessory = useFactorySlot('accessory', EmptyAccessory);
      function render(path: string): ReactNode {
        const { data, error, pending } = listings.get(path) ?? { pending: true };
        return (
          <div className={css['file-tree']!} aria-busy={pending || undefined}>
            {error !== undefined && status(formatError(error))}
            {!data && error === undefined && status(t('loadingFiles'))}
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
                      <FileTypeIcon
                        path={entry.path}
                        kind={entry.directory ? folderKind : 'file'}
                        size={15}
                      />
                      <span>{entry.name}</span>
                    </button>
                    <Accessory entry={entry} />
                  </div>
                  {entry.directory && open && render(entry.path)}
                </Fragment>
              );
            })}
            {data?.length === 0 && status(t('empty'))}
          </div>
        );
      }
      return render(path);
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
