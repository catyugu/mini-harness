import './frame.css';
import './responsive.css';
import './panels.css';
import { Slot } from '@mini-harness/ui-renderer/browser/slot';
import { useLayoutEffect, useRef, type ComponentType, type CSSProperties } from 'react';
import { Button, IconButton, ModalDialog, OverflowActions } from '@mini-harness/ui-components';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { PropsLocale, SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';
import { Service, type Context } from 'mini-harness/cordis';
import type { DialogViewProps, PageContribution, PageViewProps } from './api.ts';
import { MAIN_CONVERSATION_KEY } from './api.ts';
import { createLayout } from './layout.ts';
import { registerConfirmations } from './confirmation.tsx';
import { createRightTabs } from './right-tabs.ts';
import { RightTabsHeader, RightTabsBody } from './right-tabs-view.tsx';

const headerSpace = (host: HTMLElement) => host.parentElement!;
const headerWidth = (space: HTMLElement) => {
  const context = space.querySelector('#headerContext');
  const hasContext = context?.querySelector(':scope > :not([hidden])');
  return (
    space.clientWidth -
    (hasContext ? Math.min(64, space.clientWidth * 0.3) + (parseFloat(getComputedStyle(space).gap) || 0) : 0)
  );
};

interface Page {
  id: string;
  title?: LocalizedText;
}

function setup(ctx: Context) {
  ctx.locale.register('layout', { en, zh });
  const tabs = createRightTabs((focus): void => layout.panelChanged(focus), ctx);
  const layout = createLayout(tabs, ctx.fiber.signal, (error) => ctx.logger.error(error));
  const updates = new EventTarget();
  const slotRegistry = ctx.miniSlots;
  const sidebarPrimary = slotRegistry.declare('sidebar.primary', 'list');
  const sidebarActions = slotRegistry.declare('sidebar.actions', 'list');
  const navigation = slotRegistry.declare('sidebar.navigation', 'list');
  const sidebarFooter = slotRegistry.declare('sidebar.footer', 'list');
  const headerActions = slotRegistry.declare('header.actions', 'list');
  const headerContext = slotRegistry.declare('header.context', 'list');
  const headerTitle = slotRegistry.declare('header.title', 'single');
  const mainOutlet = slotRegistry.declare('main', 'keyed');
  const dialogOutlet = slotRegistry.declare('dialog.root', 'list');
  let snapshot: { active: string | undefined; pages: readonly Page[] } = { active: undefined, pages: [] };
  const subscribe = (notify: () => void) => {
    updates.addEventListener('change', notify);
    return () => updates.removeEventListener('change', notify);
  };
  const readPages = () => snapshot;
  function publish(next: typeof snapshot) {
    snapshot = next;
    updates.dispatchEvent(new Event('change'));
  }
  function selectPage(id?: string) {
    if (id && !snapshot.pages.some((page) => page.id === id)) throw new Error('Unknown page: ' + id);
    if (id) {
      tabs.setPanel(false);
      layout.closeDrawer(false);
    }
    if (id !== snapshot.active) publish({ ...snapshot, active: id });
  }
  function registerPage(caller: Context, page: Page, View: ComponentType<PageViewProps>) {
    if (snapshot.pages.some(({ id }) => id === page.id)) throw new Error('Duplicate page: ' + page.id);
    const { title } = page;
    const PageView = caller.miniSlots.bind(
      (_owner: SlotViewProps) => ({}),
      function PageView({
        signal,
        active,
        text,
      }: SlotViewProps & PropsLocale<'layout'> & { active?: boolean }) {
        const ref = useRef<HTMLElement>(null);
        useLayoutEffect(() => {
          if (!active) return;
          if (title) ref.current?.focus();
          else ref.current?.querySelector<HTMLElement>('[tabindex="-1"]')?.focus();
        }, [active, title]);
        return (
          <section
            className={title ? 'plugin-page ui-content-width' : 'ui-contents'}
            tabIndex={title ? -1 : undefined}
            ref={ref}
          >
            {title ? (
              <>
                <header>
                  <h1>{text(title)}</h1>
                </header>
                <div className="plugin-page-body">
                  <View signal={signal} />
                </div>
              </>
            ) : (
              <View signal={signal} />
            )}
          </section>
        );
      },
      'layout',
    );
    const release = caller.miniSlots.register('main', PageView, { key: page.id });
    publish({ ...snapshot, pages: [...snapshot.pages, page] });
    return () => {
      release();
      publish({
        active: snapshot.active === page.id ? undefined : snapshot.active,
        pages: snapshot.pages.filter((item) => item !== page),
      });
    };
  }
  const pages = {
    mainKey: MAIN_CONVERSATION_KEY,
    getSnapshot: () => snapshot.active,
    subscribe,
    open: selectPage,
    register(id: string, View: ComponentType<PageViewProps>) {
      const caller = Service.caller(this);
      return caller.effect(() => registerPage(caller, { id }, View));
    },
    contribute(id: string, { View, title, order }: PageContribution) {
      const caller = Service.caller(this);
      return caller.effect(function* () {
        yield registerPage(caller, { id, title }, View);
        const ButtonView = caller.miniSlots.bind(
          (_owner: SlotViewProps) => ({ hooks: { page: pages }, title, activate: () => selectPage(id), id }),
          function PageButton({ signal, usePage, title, activate, id, text }) {
            const active = usePage((value) => value);
            return (
              <Button
                variant="quiet"
                className="ui-nav-action ui-truncate"
                title={text(title)}
                aria-current={active === id ? 'page' : undefined}
                onClick={() => {
                  if (!signal.aborted) activate();
                }}
              >
                {text(title)}
              </Button>
            );
          },
          'layout',
        );
        yield caller.miniSlots.register('sidebar.actions', ButtonView, {
          key: 'page:' + id,
          ...(order === undefined ? {} : { order }),
        });
      });
    },
  };
  const dialogs = {
    confirm: registerConfirmations(ctx),
    create<T>(title: LocalizedText, View: ComponentType<DialogViewProps<T>>, className?: string) {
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
      const Dialog = caller.miniSlots.bind(
        (_owner: SlotViewProps) => ({
          hooks: { request: { getSnapshot: read, subscribe } },
          title,
          dismiss: (current: NonNullable<typeof request>) => {
            if (request === current) close();
          },
        }),
        function Dialog({ useRequest, title, dismiss, t, text }) {
          const current = useRequest((value) => value);
          if (!current) return null;
          return (
            <ModalDialog
              key={current.id}
              title={text(title)}
              closeLabel={t('close')}
              close={() => dismiss(current)}
              {...(className === undefined ? {} : { className })}
            >
              <View data={current.data} signal={current.lifetime.signal} close={() => dismiss(current)} />
            </ModalDialog>
          );
        },
        'layout',
      );
      const release = caller.miniSlots.register('dialog.root', Dialog);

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
  ctx.provide('miniTabs', tabs);
  ctx.provide('miniDialogs', Service.track(dialogs));

  const AppFrame = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: {
        pages: { getSnapshot: readPages, subscribe },
        title: headerTitle,
        frame: layout,
        tabs,
      },
      outlets: {
        sidebarPrimary,
        sidebarActions,
        navigation,
        sidebarFooter,
        headerTitle,
        headerActions,
        headerContext,
        mainOutlet,
        dialogOutlet,
        tabs: tabs.outlet,
        tabTitles: tabs.titleOutlet,
      },
      focus: layout.focus,
      keydown: layout.keydown,
      sidebarHandle: layout.handle('sidebar'),
      panelHandle: layout.handle('panel'),
      closeDrawer: layout.closeDrawer,
      dismiss: layout.dismiss,
      toggleSidebar: layout.toggleSidebar,
      togglePanel: () => tabs.setPanel(!tabs.panelOpen(), true),
      selectTab: tabs.select,
      closeTab: tabs.close,
      closePanel: () => tabs.setPanel(false, true),
    }),
    function AppFrame({
      signal,
      usePages,
      useTitle,
      useFrame,
      useTabs,
      outlets,
      focus,
      keydown,
      sidebarHandle,
      panelHandle,
      closeDrawer,
      dismiss,
      toggleSidebar,
      togglePanel,
      selectTab,
      closeTab,
      closePanel,
      t,
      text,
    }) {
      const root = useRef<HTMLDivElement>(null);
      const active = usePages((value) => value.active);
      const pages = usePages((value) => value.pages);
      const hasTitle = useTitle((views) => views.length > 0);
      const frame = useFrame((value) => value);
      const panel = useTabs((value) => value);
      const sidebarModal = frame.modal === 'sidebar';
      const panelModal = frame.modal === 'inspector';
      useLayoutEffect(() => focus(root.current!), [frame]);
      useLayoutEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => keydown(event, root.current!);
        document.addEventListener('keydown', handleKeyDown, { signal });
        return () => document.removeEventListener('keydown', handleKeyDown);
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
            <div className="sidebar-top">
              <div className="brand">
                <img src="/logo.svg" width="28" height="28" alt="" />
                <span>mini-harness</span>
              </div>
              <IconButton
                id="sidebarClose"
                name="close"
                label={t('closeNavigation')}
                hidden={!frame.mobile}
                onClick={() => closeDrawer()}
              />
            </div>
            <div id="sidebarPrimary">
              <Slot outlet={outlets.sidebarPrimary} />
            </div>
            <div id="sidebarExtensions">
              <Slot outlet={outlets.sidebarActions} />
            </div>
            <div id="navigationSlot">
              <Slot outlet={outlets.navigation} />
            </div>
            <div className="sidebar-bottom" id="sidebarFooter">
              <Slot outlet={outlets.sidebarFooter} />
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
            <header className="topbar">
              <IconButton
                id="sidebarOpen"
                name="menu"
                label={t('toggleNavigation')}
                aria-controls="sidebar"
                aria-expanded={frame.mobile ? frame.drawer : frame.desktopSidebar}
                onClick={toggleSidebar}
              />
              <div className="title-block" id="titleBlock" hidden={active !== undefined}>
                {hasTitle && <Slot outlet={outlets.headerTitle} />}
                <div className="header-meta" id="headerMeta">
                  <div className="header-context" id="headerContext">
                    <Slot outlet={outlets.headerContext} />
                  </div>
                  <Slot
                    outlet={outlets.headerActions}
                    place={(actions) => (
                      <OverflowActions
                        id="headerActions"
                        label={t('moreConversationControls')}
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
                label={t('openPanel')}
                aria-controls="inspector"
                aria-expanded={frame.panelOpen}
                onClick={() => {
                  if (!signal.aborted) togglePanel();
                }}
              />
            </header>
            <div id="mainSlot" data-page={active === undefined ? undefined : ''}>
              <div className="main-layer" hidden={active !== undefined}>
                <Slot outlet={outlets.mainOutlet} entryKey={MAIN_CONVERSATION_KEY} />
              </div>
              {pages.map((page) => (
                <div className="main-layer" key={page.id} hidden={active !== page.id}>
                  <Slot
                    outlet={outlets.mainOutlet}
                    entryKey={page.id}
                    owner={{ active: active === page.id }}
                  />
                </div>
              ))}
            </div>
          </main>
          <aside
            id="inspector"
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
            <RightTabsHeader
              state={panel}
              outlet={outlets.tabTitles}
              select={selectTab}
              closeTab={closeTab}
              closePanel={closePanel}
              t={t}
              text={text}
            />
            <RightTabsBody state={panel} outlet={outlets.tabs} t={t} text={text} />
          </aside>
          <div id="dialogSlot">
            <Slot outlet={outlets.dialogOutlet} />
          </div>
        </div>
      );
    },
    'layout',
  );
  ctx.miniSlots.register('app.root', AppFrame, {
    key: 'layout',
    children: [
      'sidebar.primary',
      'sidebar.actions',
      'sidebar.navigation',
      'sidebar.footer',
      'header.title',
      'header.actions',
      'header.context',
      'main',
      'dialog.root',
      'panel.tab',
      'panel.tab.title',
    ],
  });
}

export default {
  inject: ['miniSlots', 'locale'],
  provide: ['miniLayout', 'miniPages', 'miniTabs', 'miniDialogs'],
  apply: setup,
};
