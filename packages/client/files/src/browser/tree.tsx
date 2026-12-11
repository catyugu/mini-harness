import { useMemo, type ReactNode } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { FactoryViewProps } from '@mini-harness/ui-slots/browser/api';
import { Button, FileTypeIcon, Icon } from '@mini-harness/ui-components';
import type { TreeEntry, FileTreeInput } from './api.ts';
import type {} from './locale.ts';

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const parentOf = (path: string, root: string) =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : root;

function levelsOf({ entries, root }: FileTreeInput) {
  const paths = new Map<string, TreeEntry>();
  for (const entry of entries)
    if (entry.path !== root && !paths.has(entry.path)) paths.set(entry.path, entry);
  for (const entry of entries) {
    if (entry.path === root) continue;
    for (
      let parent = parentOf(entry.path, root);
      parent && parent !== root && !paths.has(parent);
      parent = parentOf(parent, root)
    ) {
      paths.set(parent, {
        path: parent,
        name: parent.slice(parent.lastIndexOf('/') + 1),
        meta: { kind: 'directory' },
      });
    }
  }
  const levels = new Map<string, TreeEntry[]>();
  for (const entry of paths.values()) {
    const parent = parentOf(entry.path, root);
    const level = levels.get(parent) ?? [];
    level.push(entry);
    levels.set(parent, level);
  }
  const kind = (entry: TreeEntry) => entry.meta?.kind ?? (levels.has(entry.path) ? 'directory' : 'file');
  for (const level of levels.values())
    level.sort(
      (a, b) =>
        Number(kind(b) === 'directory') - Number(kind(a) === 'directory') || byName.compare(a.name, b.name),
    );
  return { levels, kind };
}

function Name({ name, query }: { name: string; query?: string }) {
  if (!query) return <span className="ui-truncate ui-fill">{name}</span>;
  const parts: ReactNode[] = [];
  let start = 0;
  let index = name.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  while (index >= 0) {
    parts.push(name.slice(start, index), <mark key={index}>{name.slice(index, index + query.length)}</mark>);
    start = index + query.length;
    index = name.toLocaleLowerCase().indexOf(query.toLocaleLowerCase(), start);
  }
  return (
    <span className="ui-truncate ui-fill">
      {parts}
      {name.slice(start)}
    </span>
  );
}

export function registerTree(ctx: Context) {
  ctx.miniSlots.registerFactory(
    'sidebar.files.tree',
    ctx.miniSlots.bind(
      (_owner: Observable<FactoryViewProps<'sidebar.files.tree'>>) => ({}),
      function FileTree({ components: { accessory: Accessory }, t, ...input }) {
        const { levels, kind } = useMemo(() => levelsOf(input), [input.entries, input.root]);
        const expanded = new Set(input.expanded);
        function level(path: string): ReactNode {
          const state = input.directories?.[path];
          const entries = levels.get(path) ?? [];
          if (state?.loading)
            return (
              <p className="hint" role="status">
                {t('loadingFiles')}
              </p>
            );
          return (
            <ul className="file-tree">
              {state?.failure && (
                <li className="form-error" role="status">
                  {state.failure}
                </li>
              )}
              {entries.map((entry) => {
                const type = kind(entry);
                const directory = type === 'directory';
                const open = directory && expanded.has(entry.path);
                const disabled = type === 'other' || (!directory && input.canOpen?.(entry) === false);
                const current = input.current === entry.path;
                let iconKind: 'file' | 'directory' | 'directory-open' = 'file';
                if (directory) iconKind = open ? 'directory-open' : 'directory';
                return (
                  <li key={entry.path} data-files-path={entry.path} data-files-entry={type}>
                    <div className="file-row" data-hidden={entry.meta?.hidden || undefined}>
                      <Button
                        variant="quiet"
                        className="file-entry"
                        title={disabled ? t('noViewer') : entry.path}
                        disabled={disabled}
                        aria-expanded={directory ? open : undefined}
                        aria-current={current || undefined}
                        ref={current ? input.currentRef : undefined}
                        {...(type === 'other' ? {} : input.rowTriggerProps?.(entry, type))}
                        onClick={() => {
                          if (directory) input.onToggle(entry, !open);
                          else input.onOpen(entry);
                        }}
                      >
                        {directory && (
                          <Icon
                            name="chevron"
                            className={open ? 'folder-chevron expanded' : 'folder-chevron'}
                          />
                        )}
                        <FileTypeIcon path={entry.path} kind={iconKind} />
                        <Name name={entry.name} {...(input.highlight ? { query: input.highlight } : {})} />
                      </Button>
                      <Accessory entry={entry} />
                    </div>
                    {open && level(entry.path)}
                  </li>
                );
              })}
              {!entries.length && !state?.failure && state?.omitted !== 'unmatched' && (
                <li className="hint">{t(state?.omitted === 'hidden' ? 'emptyHidden' : 'empty')}</li>
              )}
              {state?.truncated && <li className="hint">{t('truncated')}</li>}
            </ul>
          );
        }
        return level(input.root);
      },
      'files',
    ),
    {
      scope: 'root',
      slots: { accessory: { scope: 'root', component: () => null } },
    },
  );
}
