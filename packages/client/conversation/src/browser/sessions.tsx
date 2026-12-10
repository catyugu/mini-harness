import type { SessionSearchResult } from '@mini-harness/sessions/identity';
import { Button, IconButton } from '@mini-harness/ui-components';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { SessionSummary } from '@mini-harness/conversation/session-data';

function highlight(text: string, start: number, end: number) {
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

export interface SessionTreeOptions {
  t: TranslateNS<'conversation'>;
  active: string | undefined;
  expanded: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  selecting: boolean;
  query: string;
  matches: ReadonlyMap<string, SessionSearchResult>;
  toggle(id: string): void;
  select(id: string, checked: boolean): void;
  activate(id: string): void;
  rename(item: SessionSummary): void;
  remove(item: SessionSummary): void;
}

export function SessionTree({
  children,
  options,
  parent = null,
}: {
  children: ReadonlyMap<string | null, SessionSummary[]>;
  options: SessionTreeOptions;
  parent?: string | null;
}) {
  const { t } = options;
  return (
    <ul className="session-branch">
      {children.get(parent)?.map((item) => {
        const active = item.id === options.active;
        const open = options.expanded.has(item.id) || Boolean(options.query);
        const hit = options.matches.get(item.id);
        const start = item.title.toLowerCase().indexOf(options.query);
        const titleMatch = hit?.field === 'title' && hit.snippet === item.title;
        let title: string | ReturnType<typeof highlight> = item.title;
        if (titleMatch) title = highlight(item.title, ...hit.match);
        else if (options.query && start >= 0)
          title = highlight(item.title, start, start + options.query.length);
        const status = item.waitingForUser ? 'waiting-for-user' : item.run?.state;
        const waiting = status === 'waiting-for-user';
        const current = active ? 'page' : undefined;
        return (
          <li key={item.id}>
            <div className={'session-row ui-list-row' + (active ? ' active' : '')}>
              {children.has(item.id) && (
                <IconButton
                  id={'tree-' + item.id}
                  label={t(open ? 'collapseItem' : 'expandItem', { name: item.title })}
                  name="chevron"
                  className="tree-button"
                  aria-expanded={open}
                  onClick={() => options.toggle(item.id)}
                />
              )}
              {options.selecting ? (
                <>
                  <input
                    type="checkbox"
                    name="selected-sessions"
                    id={'select-' + item.id}
                    checked={options.selected.has(item.id)}
                    aria-label={t('selectItem', { name: item.title })}
                    onChange={({ currentTarget }) => options.select(item.id, currentTarget.checked)}
                  />
                  <label htmlFor={'select-' + item.id}>{title}</label>
                </>
              ) : (
                <>
                  <Button
                    id={'session-' + item.id}
                    variant="quiet"
                    className="session-name ui-fill ui-truncate"
                    title={item.title}
                    aria-current={current}
                    onClick={() => options.activate(item.id)}
                  >
                    {title}
                  </Button>
                  <div className="session-actions">
                    <IconButton
                      id={'rename-' + item.id}
                      label={t('renameItem', { name: item.title })}
                      name="edit"
                      onClick={() => options.rename(item)}
                    />
                    <IconButton
                      id={'delete-' + item.id}
                      label={t('deleteItem', { name: item.title })}
                      name="trash"
                      onClick={() => options.remove(item)}
                    />
                  </div>
                </>
              )}
              {(waiting || status === 'running' || status === 'queued') && (
                <span
                  className="run-state"
                  data-state={status}
                  title={waiting ? t('waiting') : (item.run?.error ?? t(status))}
                >
                  {waiting ? t('waiting') : t(status)}
                </span>
              )}
            </div>
            {hit?.field === 'message' && (
              <div className="session-match">{highlight(hit.snippet, ...hit.match)}</div>
            )}
            {open && children.has(item.id) && (
              <SessionTree children={children} options={options} parent={item.id} />
            )}
          </li>
        );
      })}
    </ul>
  );
}
