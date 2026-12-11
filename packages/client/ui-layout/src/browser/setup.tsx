import './frame.css';
import './responsive.css';
import './panels.css';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps, SlotProps, SlotView, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { IconButton } from '@mini-harness/ui-components';
import { en, zh } from './locale.ts';
import { createLayout } from './layout.ts';
import { createRightTabs } from './right-tabs.ts';
import { registerRightbar } from './right-tabs-view.tsx';
import { registerSidebar } from './sidebar.tsx';
import { createDialogs } from './dialogs.tsx';
import { registerNotices } from './notices.tsx';

function setup(ctx: Context) {
  ctx.locale.register('layout', { en, zh });
  const slots = ctx.miniSlots;
  const tabs = createRightTabs((focus): void => layout.panelChanged(focus), ctx);
  const layout = createLayout(tabs, ctx.fiber.signal, (error) => ctx.logger.error(error));
  const { subscribe, notify } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const main = slots.outlet('main');
  let selected: string | undefined;
  let automatic = true;
  const preferred = () => {
    const entries = main.getSnapshot();
    return entries.find((entry) => entry.metadata?.primary)?.key ?? entries[0]?.key;
  };
  function reconcilePage() {
    const entries = main.getSnapshot();
    const present = entries.some((entry) => entry.key === selected);
    let next = selected;
    if (!present) {
      next = preferred();
      automatic = true;
    } else if (automatic) next = entries.find((entry) => entry.metadata?.primary)?.key ?? selected;
    if (next !== selected) {
      selected = next;
      notify();
    }
  }
  const pages = {
    getSnapshot: () => selected,
    subscribe,
    open(id?: string) {
      if (id && !main.getSnapshot().some((entry) => entry.key === id))
        throw new Error('Unknown main panel: ' + id);
      if (id) {
        tabs.setPanel(false);
        layout.closeDrawer(false);
      }
      automatic = id === undefined;
      const next = id ?? preferred();
      if (selected === next) return;
      selected = next;
      notify();
    },
  };
  ctx.provide('miniLayout', { closeDrawer: layout.closeDrawer });
  ctx.provide('miniPages', pages);
  ctx.provide('miniTabs', tabs);

  const Frame = slots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
      hooks: { frame: layout, pages, main },
      focus: layout.focus,
      observe: layout.observe,
      keydown: layout.keydown,
      dismiss: layout.dismiss,
      sidebarHandle: layout.handle('sidebar'),
      panelHandle: layout.handle('panel'),
    }),
    'layout',
  )(function AppFrame({
    signal,
    useFrame,
    usePages,
    useMain,
    focus,
    observe,
    keydown,
    dismiss,
    sidebarHandle,
    panelHandle,
    t,
  }) {
    const root = useRef<HTMLDivElement>(null);
    const frame = useFrame((value) => value);
    const page = usePages((value) => value);
    const panels = useMain((value) => value);
    const sidebarModal = frame.modal === 'sidebar';
    const panelModal = frame.modal === 'inspector';
    useLayoutEffect(() => focus(root.current!), [frame]);
    useLayoutEffect(() => observe(root.current!), [observe]);
    useLayoutEffect(() => {
      const listener = (event: KeyboardEvent) => keydown(event, root.current!);
      document.addEventListener('keydown', listener, { signal });
      return () => document.removeEventListener('keydown', listener);
    }, [signal]);
    return (
      <div
        id="app"
        ref={root}
        className={[
          'app',
          frame.mobile && 'navigation-drawer',
          !frame.mobile && !frame.desktopSidebar && 'sidebar-collapsed',
          frame.panelOpen && 'right-open',
          frame.floating && 'panel-drawer',
          frame.resizing && 'resizing',
        ]
          .filter(Boolean)
          .join(' ')}
        style={
          {
            '--left-width': frame.leftWidth + 'px',
            '--right-width': frame.right + 'px',
            '--app-height': frame.height + 'px',
          } as CSSProperties
        }
      >
        <aside
          id="sidebar"
          tabIndex={-1}
          className={sidebarModal ? 'sidebar open' : 'sidebar'}
          aria-label={t('conversations')}
          role={sidebarModal ? 'dialog' : undefined}
          aria-modal={sidebarModal || undefined}
          inert={panelModal || (frame.mobile && !frame.drawer)}
        >
          <div
            id="sidebarResize"
            className="panel-resize"
            role="separator"
            aria-label={t('resizeNavigation')}
            aria-orientation="vertical"
            aria-controls="sidebar"
            hidden={frame.mobile || !frame.desktopSidebar}
            {...sidebarHandle}
            aria-valuemin={frame.leftMin}
            aria-valuemax={frame.leftMax}
            aria-valuenow={frame.left}
            tabIndex={0}
          />
          <div className="sidebar-content">
            <Slot name="sidebar" owner={{ wide: frame.mobile || frame.desktopSidebar }} />
          </div>
        </aside>
        <button
          id="overlay"
          className="overlay"
          type="button"
          aria-label={t(panelModal ? 'dismissPanel' : 'closeNavigation')}
          tabIndex={-1}
          hidden={!frame.modal}
          onClick={dismiss}
        />
        <main className="main" id="main" tabIndex={-1} inert={frame.modal !== undefined}>
          <Slot name="shell.leading" />
          <MainPanels active={page} panels={panels} />
          <Slot name="shell.bottom" />
        </main>
        <aside
          id="inspector"
          tabIndex={-1}
          className="right-panel"
          aria-label={t('workspacePanel')}
          role={panelModal ? 'dialog' : undefined}
          aria-modal={panelModal || undefined}
          inert={!frame.panelOpen}
        >
          <div
            id="panelResize"
            className="panel-resize"
            role="separator"
            aria-label={t('resizePanel')}
            aria-orientation="vertical"
            aria-controls="inspector"
            hidden={!frame.panelOpen || frame.floating}
            {...panelHandle}
            aria-valuemin={frame.rightMin}
            aria-valuemax={frame.rightMax}
            aria-valuenow={frame.right}
            tabIndex={0}
          />
          <div className="rightbar-content">
            <Slot name="rightbar" />
          </div>
        </aside>
        <Slot name="shell.overlay" />
      </div>
    );
  });
  slots.register('root', Frame, {
    children: {
      sidebar: { kind: 'single', scope: 'root' },
      main: { kind: 'keyed', scope: 'root' },
      rightbar: { kind: 'single', scope: 'root' },
      'shell.leading': { kind: 'single', scope: 'root' },
      'shell.bottom': { kind: 'single', scope: 'root' },
      'shell.overlay': { kind: 'list', scope: 'root' },
    },
  });
  ctx.effect(() => main.subscribe(reconcilePage));
  reconcilePage();
  ctx.provide('miniDialogs', createDialogs(ctx));
  registerNotices(ctx);
  registerSidebar(ctx, layout);
  registerRightbar(ctx, tabs, layout);
  const bindControls = slots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
      hooks: { frame: layout },
      toggle: layout.toggleSidebar,
      panel: () => tabs.setPanel(!tabs.panelOpen(), true),
    }),
    'layout',
  );
  slots.register(
    'conversation.header.leading',
    bindControls(function HeaderControls({ useFrame, toggle, panel, t }) {
      const frame = useFrame((value) => value);
      return (
        <div className="layout-navigation">
          <NavigationButtons frame={frame} toggle={toggle} panel={panel} t={t}>
            <Slot name="sidebar.toggle.badge" />
          </NavigationButtons>
        </div>
      );
    }),
    { children: { 'sidebar.toggle.badge': { kind: 'single', scope: 'root' } } },
  );
  slots.register(
    'shell.leading',
    bindControls(function PageNavigation({ useFrame, toggle, panel, t }) {
      const frame = useFrame((value) => value);
      return (
        <div className="page-navigation">
          <NavigationButtons frame={frame} toggle={toggle} panel={panel} t={t} />
        </div>
      );
    }),
    {},
  );
}

export default {
  inject: ['miniSlots', 'locale'],
  provide: ['miniLayout', 'miniPages', 'miniTabs', 'miniDialogs', 'miniNotices'],
  apply: setup,
};

function MainPanels({
  active,
  panels,
}: {
  active: string | undefined;
  panels: readonly SlotView<SlotProps<'main'>, { primary?: boolean } | undefined>[];
}) {
  const [visited, setVisited] = useState<ReadonlySet<string>>(new Set());
  const available = new Set(panels.map(({ key }) => key!));
  useLayoutEffect(() => {
    setVisited((previous) => {
      const next = new Set([...previous, ...(active ? [active] : [])].filter((id) => available.has(id)));
      if (next.size === previous.size && [...next].every((id) => previous.has(id))) return previous;
      return next;
    });
  }, [active, panels]);
  return [...new Set([...visited, ...(active ? [active] : [])])]
    .filter((id) => available.has(id))
    .map((id) => (
      <div className="main-pane" key={id} hidden={id !== active}>
        <Slot name="main" entryKey={id} />
      </div>
    ));
}

function NavigationButtons({
  frame,
  toggle,
  panel,
  t,
  children,
}: {
  frame: ReturnType<ReturnType<typeof createLayout>['getSnapshot']>;
  toggle(): void;
  panel(): void;
  t: TranslateNS<'layout'>;
  children?: ReactNode;
}) {
  return (
    <>
      <IconButton
        data-layout-control="sidebar"
        name="menu"
        label={t('toggleNavigation')}
        aria-controls="sidebar"
        aria-expanded={frame.mobile ? frame.drawer : frame.desktopSidebar}
        onClick={toggle}
      />
      {children}
      <IconButton
        data-layout-control="panel"
        name="panel-right"
        label={t('openPanel')}
        aria-controls="inspector"
        aria-expanded={frame.panelOpen}
        onClick={panel}
      />
    </>
  );
}
