import './frame.css';
import './responsive.css';
import './panels.css';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps, SlotProps, SlotView } from '@mini-harness/ui-slots/browser/api';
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
  let selected: string | undefined;
  const pages = {
    getSnapshot: () => selected,
    subscribe,
    open(id?: string) {
      if (
        id &&
        !slots
          .outlet('main')
          .getSnapshot()
          .some((entry) => entry.key === id)
      )
        throw new Error('Unknown main panel: ' + id);
      if (id) {
        tabs.setPanel(false);
        layout.closeDrawer(false);
      }
      if (selected === id) return;
      selected = id;
      notify();
    },
  };
  ctx.provide('miniLayout', { closeDrawer: layout.closeDrawer });
  ctx.provide('miniPages', pages);
  ctx.provide('miniTabs', tabs);

  const Frame = slots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
      hooks: { frame: layout, pages, main: slots.outlet('main') },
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
    const selected = usePages((value) => value);
    const panels = useMain((value) => value);
    const page = selected ?? panels.find((entry) => entry.metadata?.primary)?.key ?? panels[0]?.key;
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
        <main className="main" id="main" inert={frame.modal !== undefined}>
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
  ctx.effect(() =>
    slots.outlet('main').subscribe(() => {
      if (
        selected &&
        !slots
          .outlet('main')
          .getSnapshot()
          .some((entry) => entry.key === selected)
      )
        pages.open();
    }),
  );
  ctx.provide('miniDialogs', createDialogs(ctx));
  registerNotices(ctx);
  registerSidebar(ctx, layout);
  registerRightbar(ctx, tabs, layout);
  const Controls = slots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
      hooks: { frame: layout, pages, main: slots.outlet('main') },
      toggle: layout.toggleSidebar,
      panel: () => tabs.setPanel(!tabs.panelOpen(), true),
    }),
    'layout',
  )(function NavigationControls({ useFrame, usePages, toggle, panel, t }) {
    const frame = useFrame((value) => value);
    const page = usePages((value) => value);
    return (
      <>
        <IconButton
          id="sidebarOpen"
          name="menu"
          label={t('toggleNavigation')}
          aria-controls="sidebar"
          aria-expanded={frame.mobile ? frame.drawer : frame.desktopSidebar}
          onClick={toggle}
        />
        <Slot name="sidebar.toggle.badge" />
        <IconButton
          id="inspectorOpen"
          name="panel-right"
          label={t('openPanel')}
          aria-controls="inspector"
          aria-expanded={frame.panelOpen}
          onClick={panel}
          hidden={page !== undefined}
        />
      </>
    );
  });
  slots.register('conversation.header.leading', Controls, {
    children: { 'sidebar.toggle.badge': { kind: 'single', scope: 'root' } },
  });
  const PageNavigation = slots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
      hooks: { pages, frame: layout, main: slots.outlet('main') },
      toggle: layout.toggleSidebar,
      panel: () => tabs.setPanel(!tabs.panelOpen(), true),
    }),
    'layout',
  )(function PageNavigation({ usePages, useFrame, useMain, toggle, panel, t }) {
    const page = usePages((value) => value);
    const frame = useFrame((value) => value);
    const defaultMain = useMain((entries) => entries.some((entry) => entry.metadata?.primary));
    if (!page && defaultMain) return null;
    return (
      <div className="page-navigation">
        <IconButton
          id={page ? undefined : 'sidebarOpen'}
          name="menu"
          label={t('toggleNavigation')}
          aria-controls="sidebar"
          aria-expanded={frame.mobile ? frame.drawer : frame.desktopSidebar}
          onClick={toggle}
        />
        {!page && (
          <IconButton
            id="inspectorOpen"
            name="panel-right"
            label={t('openPanel')}
            aria-controls="inspector"
            aria-expanded={frame.panelOpen}
            onClick={panel}
          />
        )}
      </div>
    );
  });
  slots.register('shell.leading', PageNavigation, {});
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
