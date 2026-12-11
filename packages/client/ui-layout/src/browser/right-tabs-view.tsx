import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button, IconButton, usePopover } from '@mini-harness/ui-components';
import type { PanelView } from './right-tabs.ts';
import type { PropsLocale, SlotOutlet, SlotProps, SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { createRightTabs } from './right-tabs.ts';

type PanelProps = Pick<PropsLocale<'layout'>, 't' | 'text'> & {
  state: PanelView;
  select(id?: string): void;
  closeTab(id: string): void;
  closePanel(): void;
  titleOutlet: SlotOutlet<
    SlotProps<'sidebar.right.pane.tab.title'>,
    undefined,
    'sidebar.right.pane.tab.title'
  >;
  menuOutlet: SlotOutlet<SlotProps<'sidebar.right.tab.menu.item'>, undefined, 'sidebar.right.tab.menu.item'>;
  hasMenu: boolean;
  signal: AbortSignal;
};

function RightTabsHeader({
  state,
  select,
  closeTab,
  closePanel,
  titleOutlet,
  menuOutlet,
  hasMenu,
  signal,
  t,
  text,
}: PanelProps) {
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
    return () => observer.disconnect();
  }, [state.open]);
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
        {state.tabs.map(({ id, title, type, data }, index) => {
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
                  outlet={titleOutlet}
                  scope={state.scope}
                  entryKey={type}
                  owner={{ data, workspaceId: state.workspaceId!, active: selected }}
                  fallback={text(title)}
                />
              </Button>
              {hasMenu && (
                <TabMenu
                  outlet={menuOutlet}
                  scope={state.scope}
                  signal={signal}
                  owner={{ id, type, data, workspaceId: state.workspaceId!, close: () => closeTab(id) }}
                  label={t('tabActions')}
                />
              )}
              <IconButton
                id={id + '-close'}
                name="close"
                label={t('closeTab', { title: text(title) })}
                onClick={() => closeTab(id)}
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

const menuPlacement = {};

function TabMenu({
  outlet,
  scope,
  signal,
  owner,
  label,
}: {
  outlet: SlotOutlet<SlotProps<'sidebar.right.tab.menu.item'>, undefined, 'sidebar.right.tab.menu.item'>;
  scope: SlotViewProps['scope'];
  signal: AbortSignal;
  owner: Omit<SlotProps<'sidebar.right.tab.menu.item'>, keyof SlotViewProps | 'dismiss'>;
  label: string;
}) {
  const anchor = usePopover(signal, menuPlacement);
  return (
    <>
      <IconButton
        ref={anchor.trigger}
        name="ellipsis"
        label={label}
        aria-haspopup="menu"
        onClick={() => anchor.show()}
      />
      <div ref={anchor.panel} popover="auto" role="menu" className="ui-popover right-tab-menu">
        <Slot outlet={outlet} scope={scope} owner={{ ...owner, dismiss: anchor.hide }} />
      </div>
    </>
  );
}

export function registerRightbar(ctx: Context, tabs: ReturnType<typeof createRightTabs>) {
  const slots = ctx.miniSlots;
  const Rightbar = slots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
      hooks: { tabs, menu: slots.outlet('sidebar.right.tab.menu.item') },
      session: slots.outlet('rightbar.session'),
      titleOutlet: slots.outlet('sidebar.right.pane.tab.title'),
      menuOutlet: slots.outlet('sidebar.right.tab.menu.item'),
      select: tabs.select,
      closeTab: tabs.close,
      closePanel: () => tabs.setPanel(false, true),
    }),
    function Rightbar({
      signal,
      useTabs,
      useMenu,
      session,
      titleOutlet,
      menuOutlet,
      select,
      closeTab,
      closePanel,
      t,
      text,
    }) {
      const state = useTabs((value) => value);
      const hasMenu = useMenu((value) => value.length > 0);
      return (
        <>
          <RightTabsHeader
            state={state}
            select={select}
            closeTab={closeTab}
            closePanel={closePanel}
            titleOutlet={titleOutlet}
            menuOutlet={menuOutlet}
            hasMenu={hasMenu}
            signal={signal}
            t={t}
            text={text}
          />
          {state.workspaceId && (
            <Slot outlet={session} scope={state.scope} owner={{ workspaceId: state.workspaceId }} />
          )}
        </>
      );
    },
    'layout',
  );
  slots.register('rightbar', Rightbar, {
    children: {
      'rightbar.session': { kind: 'single', scope: 'session-maybe' },
      'sidebar.right.pane.tab.title': { kind: 'keyed', scope: 'session-maybe' },
      'sidebar.right.tab.menu.item': { kind: 'list', scope: 'session-maybe' },
    },
  });
  const Session = slots.bind(
    (_owner: Observable<SlotProps<'rightbar.session'>>) => ({
      hooks: {
        tabs,
        entries: slots.outlet('sidebar.right.tab.guide.entry'),
        actions: slots.outlet('sidebar.right.tab.guide.actions'),
      },
      outlet: slots.outlet('sidebar.right.pane.tab'),
      guide: slots.outlet('sidebar.right.tab.guide'),
      entries: slots.outlet('sidebar.right.tab.guide.entry'),
      actions: slots.outlet('sidebar.right.tab.guide.actions'),
    }),
    function RightbarSession({
      signal,
      useTabs,
      useEntries,
      useActions,
      outlet,
      guide,
      entries,
      actions,
      workspaceId,
      t,
    }) {
      const state = useTabs((value) => value);
      const providers = useEntries((value) => value);
      const hasActions = useActions((value) => value.length > 0);
      const [unpinned, setUnpinned] = useState<ReadonlySet<string>>(new Set());
      function open(id: string) {
        if (!signal.aborted) providers.find((entry) => entry.key === id)?.metadata.open(workspaceId);
      }
      const cards = providers.map(({ key, metadata }) => ({
        id: key!,
        title: metadata.title,
        pinned: !unpinned.has(key!),
      }));
      return (
        <div id="inspectorContent" className="right-content">
          <div className="right-start" hidden={Boolean(state.active)}>
            <Slot
              outlet={guide}
              owner={{ workspaceId }}
              fallback={
                <>
                  <div className="right-start-menu">
                    {providers
                      .filter(({ key }) => !unpinned.has(key!))
                      .map(({ key }) => (
                        <Slot
                          key={key}
                          outlet={entries}
                          entryKey={key!}
                          owner={{ workspaceId, open: () => open(key!) }}
                        />
                      ))}
                  </div>
                  {hasActions && (
                    <GuideActions
                      outlet={actions}
                      signal={signal}
                      label={t('panelActions')}
                      owner={{
                        workspaceId,
                        entries: cards,
                        open,
                        setPinned: (id, pinned) => {
                          setUnpinned((previous) => {
                            const next = new Set(previous);
                            if (pinned) next.delete(id);
                            else next.add(id);
                            return next;
                          });
                        },
                      }}
                    />
                  )}
                </>
              }
            />
          </div>
          {state.tabs.map(
            ({ id, type, data, signal }) =>
              signal && (
                <section
                  key={id}
                  id={id}
                  className="right-tab-content"
                  role="tabpanel"
                  aria-labelledby={id + '-select'}
                  hidden={state.active !== id}
                >
                  <Slot
                    outlet={outlet}
                    entryKey={type}
                    signal={signal}
                    owner={{ data, workspaceId, active: state.open && state.active === id }}
                    fallback={<p role="alert">{t('tabError')}</p>}
                  />
                </section>
              ),
          )}
        </div>
      );
    },
    'layout',
  );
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
  outlet,
  signal,
  label,
  owner,
}: {
  outlet: SlotOutlet<
    SlotProps<'sidebar.right.tab.guide.actions'>,
    undefined,
    'sidebar.right.tab.guide.actions'
  >;
  signal: AbortSignal;
  label: string;
  owner: Omit<SlotProps<'sidebar.right.tab.guide.actions'>, keyof SlotViewProps | 'dismiss'>;
}) {
  const menu = usePopover(signal, menuPlacement);
  return (
    <>
      <IconButton
        ref={menu.trigger}
        name="ellipsis"
        label={label}
        aria-haspopup="menu"
        onClick={() => menu.show()}
      />
      <div ref={menu.panel} className="ui-popover" popover="auto" role="menu">
        <Slot outlet={outlet} owner={{ ...owner, dismiss: menu.hide }} />
      </div>
    </>
  );
}
