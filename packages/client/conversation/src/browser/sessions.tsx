import type { SessionSearchResult } from '@mini-harness/sessions/identity';
import { useRef, useState } from 'react';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { Button, IconButton, Menu, Popup } from '@mini-harness/ui-components';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { SessionSummary } from '@mini-harness/conversation/stream';
import { isRunning } from '@mini-harness/conversation/stream';
import type { SessionRowProps } from './navigation-api.ts';
import { terminalResult } from './session-data/receipts.ts';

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
  signal: AbortSignal;
  hasMenu: boolean;
  hasHover: boolean;
  t: TranslateNS<'conversation'>;
  active: string | undefined;
  receipts: ReadonlyMap<string, string>;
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
        const result = terminalResult(item.run);
        const unread = result !== undefined && options.receipts.get(item.id) !== result;
        let status: 'waiting' | 'running' | NonNullable<typeof item.run>['state'] | undefined;
        if (item.waitingForUser) status = 'waiting';
        else if (isRunning(item.run)) status = 'running';
        else if (unread) status = item.run?.state;
        const indicator = status && (
          <span
            className="session-indicator"
            data-state={status}
            role="img"
            aria-label={t(status)}
            title={t(status)}
          />
        );
        const row: SessionRowProps = {
          sessionId: item.id,
          title: item.title,
          workspaceId: item.workspaceId,
          active,
          rename: () => options.rename(item),
          remove: () => options.remove(item),
        };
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
                  <label htmlFor={'select-' + item.id}>
                    {indicator}
                    {title}
                  </label>
                </>
              ) : (
                <>
                  {indicator || <Slot name="sidebar.session.row.leading" owner={{ sessionId: item.id }} />}
                  <Button
                    id={'session-' + item.id}
                    variant="quiet"
                    className="session-name ui-fill ui-truncate"
                    title={item.title}
                    aria-current={current}
                    onClick={() => options.activate(item.id)}
                  >
                    <span className="ui-truncate">{title}</span>
                    <Slot name="sidebar.session.row.trailing" owner={{ sessionId: item.id, active }} />
                  </Button>
                  <div className="session-actions">
                    <Slot name="sidebar.workspaces.session.row.action" owner={row} />
                    {options.hasMenu && <SessionMenu options={options} row={row} />}
                    {options.hasHover && <SessionHover options={options} item={item} />}
                  </div>
                </>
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

function SessionMenu({ options, row }: { options: SessionTreeOptions; row: SessionRowProps }) {
  const label = options.t('actionsFor', { name: row.title });
  return (
    <Menu
      signal={options.signal}
      label={label}
      className="workspace-menu"
      trigger={(props) => <IconButton {...props} name="ellipsis" label={label} />}
    >
      {({ signal, close }) => (
        <Slot
          name="sidebar.workspaces.session.menu.item"
          signal={signal}
          owner={{ ...row, dismiss: close }}
        />
      )}
    </Menu>
  );
}
function SessionHover({ options, item }: { options: SessionTreeOptions; item: SessionSummary }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const label = options.t('sessionDetails');
  return (
    <>
      <IconButton
        ref={anchor}
        name="eye"
        label={label}
        aria-expanded={open}
        onPointerEnter={() => setOpen(true)}
        onPointerLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(!open)}
      />
      <Popup
        signal={options.signal}
        anchorRef={anchor}
        open={open}
        onClose={() => setOpen(false)}
        label={label}
        role="region"
        className="session-hover"
      >
        {({ signal }) => (
          <Slot
            name="sidebar.session.row.hover"
            signal={signal}
            owner={{ sessionId: item.id, summary: item }}
          />
        )}
      </Popup>
    </>
  );
}
