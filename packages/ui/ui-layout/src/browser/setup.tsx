import { Slot, ViewBoundary } from '@mini-harness/ui-slots/browser/slot';
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ComponentType,
  type CSSProperties,
} from 'react';
import { Button, closeOnBackdrop, IconButton, OverflowActions } from '@mini-harness/ui-components';
import { Service, type Context } from 'mini-harness/cordis';
import type { DialogViewProps, PageContribution, PageViewProps } from './api.ts';
import { createLayout } from './layout.ts';
import { createRightTabs } from './right-tabs.ts';
import { RightTabsHeader, RightTabsBody } from './right-tabs-view.tsx';

const headerSpace = (host: HTMLElement) => host.parentElement!;
const headerWidth = (space: HTMLElement) => {
  const context = space.querySelector('#headerContext');
  const hasContext = context?.querySelector(
    ':scope > :not([hidden], .slot-portal), :scope > .slot-portal > :not([hidden])',
  );
  return (
    space.clientWidth -
    (hasContext ? Math.min(64, space.clientWidth * 0.3) + (parseFloat(getComputedStyle(space).gap) || 0) : 0)
  );
};

interface Page {
  id: string;
  title?: string;
  View: ComponentType<PageViewProps>;
  signal: AbortSignal;
}

function PageView({ page, active }: { page: Page; active: boolean }) {
  const { View, title, signal } = page;
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (active) {
      if (title) ref.current?.focus();
      else ref.current?.querySelector<HTMLElement>('[tabindex="-1"]')?.focus();
    }
  }, [active, title]);
  return (
    <ViewBoundary key={page.id}>
      <section
        className={title ? 'plugin-page ui-content-width' : 'slot-portal'}
        tabIndex={title ? -1 : undefined}
        ref={ref}
        hidden={!active}
      >
        {title ? (
          <>
            <header>
              <h1>{title}</h1>
            </header>
            <div className="plugin-page-body">
              <View signal={signal} />
            </div>
          </>
        ) : (
          <View signal={signal} />
        )}
      </section>
    </ViewBoundary>
  );
}

function setup(ctx: Context) {
  const tabs = createRightTabs((focus): void => layout.panelChanged(focus), ctx);
  const layout = createLayout(tabs, ctx.fiber.signal);
  const pageViews = new Map<string, Page>();
  const updates = new EventTarget();
  const slotRegistry = ctx.miniSlots;
  const sidebarPrimary = slotRegistry.declare('sidebar.primary', 'list');
  const sidebarActions = slotRegistry.declare('sidebar.actions', 'list');
  const navigation = slotRegistry.declare('sidebar.navigation', 'list');
  const sidebarFooter = slotRegistry.declare('sidebar.footer', 'list');
  const headerActions = slotRegistry.declare('header.actions', 'list');
  const headerContext = slotRegistry.declare('header.context', 'list');
  const body = slotRegistry.declare('app.body', 'single');
  const dialogOutlet = slotRegistry.declare('dialog.root', 'list');
  let activePage: string | undefined;
  let title = 'New conversation';
  let snapshot: { active?: string; pages: readonly Page[] } = { pages: [] };
  const subscribe = (notify: () => void) => {
    updates.addEventListener('change', notify);
    return () => updates.removeEventListener('change', notify);
  };
  const readPages = () => snapshot;
  const readTitle = () => title;
  function publish() {
    snapshot = { active: activePage, pages: [...pageViews.values()] };
    updates.dispatchEvent(new Event('change'));
  }
  function selectPage(id?: string) {
    if (id && !pageViews.has(id)) throw new Error('Unknown page: ' + id);
    activePage = id;
    if (id) {
      tabs.setPanel(false);
      layout.closeDrawer(false);
    }
    publish();
  }
  function registerPage(view: Omit<Page, 'signal'>) {
    const lifetime = new AbortController();
    const page = { ...view, signal: lifetime.signal };
    if (pageViews.has(page.id)) throw new Error('Duplicate page: ' + page.id);
    pageViews.set(page.id, page);
    publish();
    return () => {
      lifetime.abort();
      pageViews.delete(page.id);
      if (activePage === page.id) activePage = undefined;
      publish();
    };
  }

  const pages = {
    getActive: () => activePage,
    subscribe,
    open: selectPage,
    register(id: string, View: ComponentType<PageViewProps>) {
      return Service.caller(this).effect(() => registerPage({ id, View }));
    },
    contribute(id: string, { View, title, order }: PageContribution) {
      const caller = Service.caller(this);
      return caller.effect(function* () {
        yield registerPage({ id, View, title });
        yield caller.miniSlots.register(
          'sidebar.actions',
          function PageButton({ signal }) {
            const { active } = useSyncExternalStore(subscribe, readPages);
            return (
              <Button
                variant="quiet"
                className="ui-nav-action ui-truncate"
                title={title}
                aria-current={active === id ? 'page' : undefined}
                onClick={() => {
                  if (!signal.aborted) selectPage(id);
                }}
              >
                {title}
              </Button>
            );
          },
          { key: 'page:' + id, order },
        );
      });
    },
  };
  const dialogs = {
    create<T>(title: string, View: ComponentType<DialogViewProps<T>>, className?: string) {
      const caller = Service.caller(this);
      const registration = new AbortController();
      const events = new EventTarget();
      let request: { data: T; lifetime: AbortController; id: number } | undefined;
      let nextId = 0;
      const subscribe = (notify: () => void) => {
        events.addEventListener('change', notify);
        return () => events.removeEventListener('change', notify);
      };
      const read = () => request;
      const close = () => {
        if (!request) return;
        request.lifetime.abort();
        request = undefined;
        events.dispatchEvent(new Event('change'));
      };
      const release = caller.miniSlots.register('dialog.root', function Dialog({ signal }) {
        const current = useSyncExternalStore(subscribe, read);
        const ref = useRef<HTMLDialogElement>(null);
        const lifetime = useMemo(
          () => (current ? AbortSignal.any([current.lifetime.signal, signal]) : signal),
          [current, signal],
        );
        useLayoutEffect(() => {
          const node = ref.current!;
          closeOnBackdrop(node);
          return () => {
            if (node.open) node.close();
          };
        }, []);
        useLayoutEffect(() => {
          const node = ref.current!;
          if (current && !node.open) node.showModal();
          else if (!current && node.open) node.close();
        }, [current]);
        return (
          <dialog
            ref={ref}
            className={className ? 'ui-dialog ' + className : 'ui-dialog'}
            aria-label={title}
            onClose={() => {
              if (!ref.current?.open) close();
            }}
          >
            <header className="ui-dialog-header">
              <h2>{title}</h2>
              <IconButton name="close" label={'Close ' + title.toLowerCase()} onClick={close} />
            </header>
            <div className="ui-dialog-body">
              {current && <View key={current.id} data={current.data} signal={lifetime} close={close} />}
            </div>
          </dialog>
        );
      });
      const dispose = caller.effect(() => () => {
        registration.abort();
        close();
        release();
      });
      return {
        open(data: T) {
          if (registration.signal.aborted || caller.fiber.signal.aborted) return;
          request?.lifetime.abort();
          request = { data, lifetime: new AbortController(), id: nextId++ };
          events.dispatchEvent(new Event('change'));
        },
        close,
        dispose,
      };
    },
  };
  ctx.provide('miniLayout', { closeDrawer: layout.closeDrawer });
  ctx.provide('miniPages', Service.track(pages));
  ctx.provide('miniHeader', {
    setTitle(next) {
      if (title === next) return;
      title = next;
      updates.dispatchEvent(new Event('change'));
    },
  });
  ctx.provide('miniTabs', tabs);
  ctx.provide('miniDialogs', Service.track(dialogs));

  ctx.miniSlots.register(
    'app.root',
    function AppFrame({ signal }) {
      const root = useRef<HTMLDivElement>(null);
      const { active, pages } = useSyncExternalStore(subscribe, readPages);
      const title = useSyncExternalStore(subscribe, readTitle);

      const frame = useSyncExternalStore(layout.subscribe, layout.getSnapshot);
      const sidebarModal = frame.modal === 'sidebar';
      const panelModal = frame.modal === 'inspector';
      useLayoutEffect(() => layout.focus(root.current!), [frame]);
      useLayoutEffect(() => {
        const keydown = (event: KeyboardEvent) => layout.keydown(event, root.current!);
        document.addEventListener('keydown', keydown, { signal });
        return () => document.removeEventListener('keydown', keydown);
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
            className={sidebarModal ? 'sidebar open' : 'sidebar'}
            aria-label="Conversations"
            role={sidebarModal ? 'dialog' : undefined}
            aria-modal={sidebarModal || undefined}
            inert={panelModal || (frame.mobile && !frame.drawer)}
          >
            <div
              id="sidebarResize"
              className="panel-resize"
              role="separator"
              aria-label="Resize navigation sidebar"
              aria-orientation="vertical"
              aria-controls="sidebar"
              hidden={frame.mobile || !frame.desktopSidebar}
              {...layout.handle('sidebar')}
              tabIndex={0}
            />
            <div className="sidebar-top">
              <div className="brand">
                <img src="/logo.svg" width="28" height="28" alt="" />
                <span>mini-harness</span>
              </div>
              <IconButton
                id="sidebarClose"
                name="close"
                label="Close navigation"
                hidden={!frame.mobile}
                onClick={() => layout.closeDrawer()}
              />
            </div>
            <div id="sidebarPrimary">
              <Slot outlet={sidebarPrimary} />
            </div>
            <div id="sidebarExtensions">
              <Slot outlet={sidebarActions} />
            </div>
            <div id="navigationSlot">
              <Slot outlet={navigation} />
            </div>
            <div className="sidebar-bottom" id="sidebarFooter">
              <Slot outlet={sidebarFooter} />
            </div>
          </aside>
          <button
            id="overlay"
            className="overlay"
            type="button"
            aria-label={panelModal ? 'Dismiss workspace panel' : 'Close navigation'}
            tabIndex={-1}
            hidden={!frame.modal}
            onClick={layout.dismiss}
          />
          <main className="main" id="main" inert={frame.modal !== undefined}>
            <header className="topbar">
              <IconButton
                id="sidebarOpen"
                name="menu"
                label="Toggle navigation"
                aria-controls="sidebar"
                aria-expanded={frame.mobile ? frame.drawer : frame.desktopSidebar}
                onClick={layout.toggleSidebar}
              />
              <div className="title-block" id="titleBlock" hidden={active !== undefined}>
                <strong id="viewTitle">{title}</strong>
                <div className="header-meta" id="headerMeta">
                  <div className="header-context" id="headerContext">
                    <Slot outlet={headerContext} />
                  </div>
                  <Slot
                    outlet={headerActions}
                    place={(actions) => (
                      <OverflowActions
                        id="headerActions"
                        label="More conversation controls"
                        spaceFor={headerSpace}
                        available={headerWidth}
                        actions={actions}
                      />
                    )}
                  />
                </div>
              </div>
              <IconButton
                id="inspectorOpen"
                name="panel-right"
                label="Open workspace panel"
                aria-controls="inspector"
                aria-expanded={frame.panelOpen}
                onClick={() => {
                  if (!signal.aborted) tabs.setPanel(!tabs.panelOpen(), true);
                }}
              />
            </header>
            <div id="bodySlot" hidden={active !== undefined}>
              <Slot outlet={body} />
            </div>
            <div id="mainSlot" hidden={active === undefined}>
              {pages.map((item) => (
                <PageView key={item.id} page={item} active={item.id === active} />
              ))}
            </div>
          </main>
          <aside
            id="inspector"
            className="right-panel"
            aria-label="Workspace panel"
            role={panelModal ? 'dialog' : undefined}
            aria-modal={panelModal || undefined}
            inert={!frame.panelOpen}
          >
            <div
              id="panelResize"
              className="panel-resize"
              role="separator"
              aria-label="Resize workspace panel"
              aria-orientation="vertical"
              aria-controls="inspector"
              hidden={!frame.panelOpen || frame.floating}
              {...layout.handle('panel')}
              tabIndex={0}
            />
            <RightTabsHeader tabs={tabs} />
            <RightTabsBody tabs={tabs} />
          </aside>
          <div id="dialogSlot">
            <Slot outlet={dialogOutlet} />
          </div>
        </div>
      );
    },
    { key: 'layout' },
  );
}

export default {
  inject: ['miniSlots'],
  provide: ['miniLayout', 'miniPages', 'miniHeader', 'miniTabs', 'miniDialogs'],
  apply: setup,
};
