import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button, Icon, IconButton, Menu } from '@mini-harness/ui-components';
import type { PanelView, TabItem } from './right-tabs.ts';
import type { RightSidebarPresentation } from './api.ts';
import type { createLayout } from './layout.ts';
import type { PropsLocale, SlotProps, SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { createRightTabs } from './right-tabs.ts';

type PanelProps = Pick<PropsLocale<'layout'>, 't' | 'text'> & {
  state: PanelView;
  select(id?: string): void;
  sidebar: RightSidebarPresentation;
  closePanel(): void;
  hasMenu: boolean;
  signal: AbortSignal;
};

function RightTabsHeader({ state, select, sidebar, closePanel, hasMenu, signal, t, text }: PanelProps) {
  const list = useRef<HTMLDivElement>(null);
  const seenFocus = useRef(state.focus);
  const active = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  function reveal() {
    const current = active.current;
    const bar = list.current;
    if (!current || !bar?.clientWidth || !state.open) return;
    const bounds = bar.getBoundingClientRect();
    const item = current.parentElement!.getBoundingClientRect();
    if (item.left < bounds.left) bar.scrollLeft += Math.floor(item.left - bounds.left);
    else if (item.right > bounds.right) bar.scrollLeft += Math.ceil(item.right - bounds.right);
  }

  useLayoutEffect(() => {
    const observer = new ResizeObserver(reveal);
    observer.observe(list.current!);
    for (const tab of list.current!.children) observer.observe(tab);
    return () => observer.disconnect();
  }, [state.open, state.tabs]);
  useLayoutEffect(() => {
    reveal();
    if (seenFocus.current === state.focus) return;
    seenFocus.current = state.focus;
    const home = close.current
      ?.closest('.right-panel')
      ?.querySelector<HTMLButtonElement>('.right-start-menu button');
    (active.current ?? home ?? close.current)?.focus({ preventScroll: true });
  }, [state]);

  return (
    <header>
      <span className="right-start-title" hidden={Boolean(state.active)}>
        {t('start')}
      </span>
      <div
        ref={list}
        id="rightTabList"
        className="right-tab-list"
        role="tablist"
        aria-label={t('workspaceTabs')}
        onKeyDown={(event) => {
          if (!(event.target instanceof HTMLButtonElement) || event.target.role !== 'tab') return;
          const target = event.target;
          const index = state.tabs.findIndex(({ id }) => target.id === id + '-select');
          let next: number;
          switch (event.key) {
            case 'Home':
              next = 0;
              break;
            case 'End':
              next = state.tabs.length - 1;
              break;
            case 'ArrowLeft':
              next = (index + state.tabs.length - 1) % state.tabs.length;
              break;
            case 'ArrowRight':
              next = (index + 1) % state.tabs.length;
              break;
            default:
              return;
          }
          event.preventDefault();
          select(state.tabs[next]?.id);
        }}
      >
        {state.tabs.map((tab, index) => {
          const { id, title, type } = tab;
          const selected = id === state.active;
          return (
            <div className="right-tab" key={id}>
              <Button
                ref={selected ? active : undefined}
                variant="quiet"
                id={id + '-select'}
                title={text(title)}
                role="tab"
                aria-selected={selected}
                aria-controls={id}
                tabIndex={selected || (!state.active && index === 0) ? 0 : -1}
                onClick={() => select(id)}
              >
                <Slot
                  name="sidebar.right.pane.tab.title"
                  scope={state.scope}
                  entryKey={type}
                  owner={tabOwner(tab, state.workspaceId!, sidebar, selected && state.open, state.open)}
                  fallback={text(title)}
                />
              </Button>
              {hasMenu && (
                <TabMenu
                  scope={state.scope}
                  signal={signal}
                  owner={tabOwner(tab, state.workspaceId!, sidebar, selected && state.open, state.open)}
                  label={t('tabActions')}
                />
              )}
              <IconButton
                id={id + '-close'}
                name="close"
                label={t('closeTab', { title: text(title) })}
                onClick={tab.actions.close}
              />
            </div>
          );
        })}
      </div>
      <IconButton
        id="inspectorHome"
        name="plus"
        label={t('panelHome')}
        hidden={!state.tabs.length}
        onClick={() => select()}
      />
      <IconButton
        ref={close}
        id="inspectorClose"
        name="close"
        label={t('closePanel')}
        onClick={() => closePanel()}
      />
    </header>
  );
}

function tabOwner(
  tab: TabItem,
  workspaceId: string,
  sidebar: RightSidebarPresentation,
  active: boolean,
  visible: boolean,
) {
  const { title: _title, mounted: _mounted, ...record } = tab;
  return { ...record, workspaceId, sidebar, active, visible };
}

function TabMenu({
  scope,
  signal,
  owner,
  label,
}: {
  scope: SlotViewProps['scope'];
  signal: AbortSignal;
  owner: Omit<SlotProps<'sidebar.right.tab.menu.item'>, keyof SlotViewProps | 'dismiss'>;
  label: string;
}) {
  return (
    <Menu
      signal={signal}
      label={label}
      className="right-tab-menu"
      trigger={(props) => <IconButton {...props} name="ellipsis" label={label} />}
    >
      {({ signal, close }) => (
        <Slot
          name="sidebar.right.tab.menu.item"
          scope={scope}
          signal={signal}
          owner={{ ...owner, dismiss: close }}
        />
      )}
    </Menu>
  );
}

export function registerRightbar(
  ctx: Context,
  tabs: ReturnType<typeof createRightTabs>,
  layout: ReturnType<typeof createLayout>,
) {
  const slots = ctx.miniSlots;
  const Rightbar = slots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
      hooks: { tabs, frame: layout, menu: slots.outlet('sidebar.right.tab.menu.item') },
      select: tabs.select,
      closePanel: () => tabs.setPanel(false, true),
      retain: tabs.retain,
    }),
    'layout',
  )(function Rightbar({ signal, useTabs, useFrame, useMenu, select, closePanel, retain, t, text }) {
    const state = useTabs((value) => value);
    const frame = useFrame((value) => value);
    const hasMenu = useMenu((value) => value.length > 0);
    const sidebar = { expanded: frame.panelOpen, fullscreen: frame.floating, resizing: frame.resizing };
    return (
      <>
        <RightTabsHeader
          state={state}
          sidebar={sidebar}
          select={select}
          closePanel={closePanel}
          hasMenu={hasMenu}
          signal={signal}
          t={t}
          text={text}
        />
        {state.panels
          .filter((panel) => panel.workspaceId === state.workspaceId || panel.retained)
          .map((panel) => {
            const active = panel.workspaceId === state.workspaceId;
            return (
              <div key={panel.workspaceId} className="right-session" hidden={!active}>
                <Slot
                  name="rightbar.session"
                  scope={panel.scope}
                  owner={{
                    workspaceId: panel.workspaceId,
                    active,
                    sidebar,
                    retainTab: (id, signal) => retain(panel.workspaceId, id, signal),
                  }}
                />
              </div>
            );
          })}
      </>
    );
  });
  slots.register('rightbar', Rightbar, {
    children: {
      'rightbar.session': { kind: 'single', scope: 'session-maybe' },
      'sidebar.right.pane.tab.title': { kind: 'keyed', scope: 'session-maybe' },
      'sidebar.right.tab.menu.item': { kind: 'list', scope: 'session-maybe' },
    },
  });
  const Session = slots.bind(
    (owner: Observable<SlotProps<'rightbar.session'>>, signal) => ({
      hooks: {
        panel: {
          getSnapshot: () => tabs.getPanel(owner.getSnapshot().workspaceId),
          subscribe: tabs.subscribe,
        },
        guides: tabs,
        actions: slots.outlet('sidebar.right.tab.guide.actions'),
      },
      open(id: string) {
        if (!signal.aborted)
          tabs
            .getSnapshot()
            .guides.find((entry) => entry.identity === id)
            ?.open(owner.getSnapshot().workspaceId);
      },
    }),
    'layout',
  )(function RightbarSession({
    signal,
    usePanel,
    useGuides,
    useActions,
    workspaceId,
    active,
    sidebar,
    open,
    t,
    text,
  }) {
    const state = usePanel((value) => value);
    const providers = useGuides((value) => value.guides);
    const hasActions = useActions((value) => value.length > 0);
    const [unpinned, setUnpinned] = useState<ReadonlySet<string>>(new Set());
    if (!state) return null;
    const cards = providers.map(({ identity, title }) => ({
      id: identity,
      title,
      pinned: !unpinned.has(identity),
    }));
    return (
      <div className="right-content">
        <div className="right-start" hidden={Boolean(state.active)}>
          <Slot
            name="sidebar.right.tab.guide"
            owner={{ workspaceId, active, sidebar }}
            fallback={
              <>
                <div className="right-start-menu">
                  {providers
                    .filter(({ identity }) => !unpinned.has(identity))
                    .map((entry) => {
                      const title = text(entry.title);
                      const description =
                        entry.description === undefined ? undefined : text(entry.description);
                      const activate = () => open(entry.identity);
                      return (
                        <Slot
                          key={entry.identity}
                          name="sidebar.right.tab.guide.entry"
                          entryKey={entry.providerId}
                          owner={{
                            workspaceId,
                            active,
                            sidebar,
                            entryId: entry.id,
                            kind: entry.kind,
                            title,
                            ...(description === undefined ? {} : { description }),
                            open: activate,
                          }}
                          fallback={
                            <Button variant="quiet" onClick={activate}>
                              {entry.icon && <Icon name={entry.icon} />}
                              <span>
                                <strong>{title}</strong>
                                {description && <small>{description}</small>}
                              </span>
                            </Button>
                          }
                        />
                      );
                    })}
                </div>
                {hasActions && (
                  <GuideActions
                    signal={signal}
                    label={t('panelActions')}
                    owner={{
                      workspaceId,
                      entries: cards,
                      open,
                      setPinned: (id, pinned) =>
                        setUnpinned((previous) => {
                          const next = new Set(previous);
                          if (pinned) next.delete(id);
                          else next.add(id);
                          return next;
                        }),
                    }}
                  />
                )}
              </>
            }
          />
        </div>
        {state.tabs
          .filter((tab) => tab.mounted)
          .map((tab) => {
            const selected = active && state.active === tab.id && sidebar.expanded;
            return (
              <section
                key={tab.id}
                id={tab.id}
                className="right-tab-content"
                role="tabpanel"
                aria-labelledby={tab.id + '-select'}
                hidden={state.active !== tab.id}
              >
                <Slot
                  name="sidebar.right.pane.tab"
                  entryKey={tab.type}
                  signal={tab.recordSignal}
                  owner={tabOwner(tab, workspaceId, sidebar, selected, selected)}
                  fallback={<p role="alert">{t('tabError')}</p>}
                />
              </section>
            );
          })}
      </div>
    );
  });
  slots.register('rightbar.session', Session, {
    children: {
      'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session-maybe' },
      'sidebar.right.tab.guide': { kind: 'chain', scope: 'session-maybe' },
      'sidebar.right.tab.guide.entry': { kind: 'keyed', scope: 'session-maybe' },
      'sidebar.right.tab.guide.actions': { kind: 'list', scope: 'root' },
    },
  });
}

function GuideActions({
  signal,
  label,
  owner,
}: {
  signal: AbortSignal;
  label: string;
  owner: Omit<SlotProps<'sidebar.right.tab.guide.actions'>, keyof SlotViewProps | 'dismiss'>;
}) {
  return (
    <Menu
      signal={signal}
      label={label}
      trigger={(props) => <IconButton {...props} name="ellipsis" label={label} />}
    >
      {({ signal, close }) => (
        <Slot name="sidebar.right.tab.guide.actions" signal={signal} owner={{ ...owner, dismiss: close }} />
      )}
    </Menu>
  );
}
