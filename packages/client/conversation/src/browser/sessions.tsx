import type { SessionSearchResult } from '@mini-harness/sessions/identity';
import { useState } from 'react';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { Button, IconButton, usePopover } from '@mini-harness/ui-components';
import type { SlotOutlet, SlotProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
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

type Outlet<
  N extends
    | 'sidebar.session.row.leading'
    | 'sidebar.session.row.trailing'
    | 'sidebar.session.row.hover'
    | 'sidebar.workspaces.session.row.action'
    | 'sidebar.workspaces.session.menu.item',
> = SlotOutlet<SlotProps<N>, undefined, N>;
export interface SessionTreeOptions {
  signal: AbortSignal;
  hasMenu: boolean;
  hasHover: boolean;
  outlets: {
    leading: Outlet<'sidebar.session.row.leading'>;
    trailing: Outlet<'sidebar.session.row.trailing'>;
    hover: Outlet<'sidebar.session.row.hover'>;
    action: Outlet<'sidebar.workspaces.session.row.action'>;
    menu: Outlet<'sidebar.workspaces.session.menu.item'>;
  };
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
                  {indicator || <Slot outlet={options.outlets.leading} owner={{ sessionId: item.id }} />}
                  <Button
                    id={'session-' + item.id}
                    variant="quiet"
                    className="session-name ui-fill ui-truncate"
                    title={item.title}
                    aria-current={current}
                    onClick={() => options.activate(item.id)}
                  >
                    <span className="ui-truncate">{title}</span>
                    <Slot outlet={options.outlets.trailing} owner={{ sessionId: item.id, active }} />
                  </Button>
                  <div className="session-actions">
                    <Slot outlet={options.outlets.action} owner={row} />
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

const placement = {};
function SessionMenu({ options, row }: { options: SessionTreeOptions; row: SessionRowProps }) {
  const menu = usePopover(options.signal, placement);
  return (
    <>
      <IconButton
        ref={menu.trigger}
        name="ellipsis"
        label={options.t('actionsFor', { name: row.title })}
        aria-haspopup="menu"
        onClick={() => menu.show()}
      />
      <div ref={menu.panel} className="ui-popover workspace-menu" popover="auto" role="menu">
        <Slot outlet={options.outlets.menu} owner={{ ...row, dismiss: menu.hide }} />
      </div>
    </>
  );
}
function SessionHover({ options, item }: { options: SessionTreeOptions; item: SessionSummary }) {
  const card = usePopover(options.signal, placement);
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        ref={card.trigger}
        name="info"
        label={options.t('sessionDetails')}
        onPointerEnter={() => card.show()}
        onPointerLeave={() => card.hide()}
        onFocus={() => card.show()}
        onBlur={() => card.hide()}
        onClick={() => card.show()}
      />
      <div
        ref={card.panel}
        className="ui-popover session-hover"
        popover="manual"
        onToggle={({ currentTarget }) => setOpen(currentTarget.matches(':popover-open'))}
      >
        {open && <Slot outlet={options.outlets.hover} owner={{ sessionId: item.id, summary: item }} />}
      </div>
    </>
  );
}
