import css from './style.module.css';
import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { Button } from '@mini-harness/ui-primitives';
import { en, zh } from './locale.ts';
import type { Context } from '@catyugu/mini-harness/cordis';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import { MAIN_CONVERSATION_KEY } from '../index.ts';
import { createLayout } from './layout.ts';
import { registerConfirmations } from './confirmation.tsx';
import { createRightTabs } from './right-tabs.ts';
import { RightTabsHeader, RightTabsBody } from './right-tabs-view.tsx';

function setup(ctx: Context) {
  ctx.locale.register('layout', { en, zh });
  const tabs = createRightTabs((focus): void => layout.panelChanged(focus), ctx);
  const layout = createLayout(tabs, ctx.fiber.signal, (error) => ctx.logger.error(error));
  const slotRegistry = ctx.miniSlots;
  const mainOutlet = slotRegistry.outlet('main');
  let active: string | undefined;
  const { subscribe, notify } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const hasPage = (id: string) => mainOutlet.getSnapshot().some((view) => view.key === id);
  const publish = (id?: string) => {
    if (id === active) return;
    active = id;
    notify();
  };
  ctx.effect(() =>
    mainOutlet.subscribe(() => {
      if (active !== undefined && !hasPage(active)) publish();
    }),
  );
  function selectPage(id?: string) {
    if (id !== undefined) {
      if (!id || !hasPage(id)) throw new Error('Unknown page: ' + id);
      tabs.setPanel(false);
      layout.closeDrawer(false);
    }
    publish(id);
  }
  const pages = {
    mainKey: MAIN_CONVERSATION_KEY,
    getSnapshot: () => active,
    subscribe,
    open: selectPage,
  };
  ctx.provide('miniLayout', { closeDrawer: layout.closeDrawer });
  ctx.provide('miniPages', pages);
  ctx.provide('miniTabs', tabs);
  ctx.provide('miniDialogs', { confirm: registerConfirmations(ctx) });

  ctx.miniSlots.inject('app.root', () =>
    ctx.miniSlots.register(
      {
        name: 'app.root',
        key: 'layout',
        children: {
          'sidebar.primary': { kind: 'list', scope: 'root' },
          'sidebar.actions': { kind: 'list', scope: 'root' },
          'sidebar.navigation': { kind: 'list', scope: 'root' },
          'sidebar.footer': { kind: 'list', scope: 'root' },
          'header.title': { kind: 'single', scope: 'root' },
          'header.actions': { kind: 'list', scope: 'root' },
          'header.context': { kind: 'list', scope: 'root' },
          main: { kind: 'keyed', scope: 'root' },
          'dialog.root': { kind: 'list', scope: 'root' },
          'panel.tab': { kind: 'keyed', scope: 'root' },
          'panel.tab.title': { kind: 'keyed', scope: 'root' },
        },
        inject: () => ({
          hooks: {
            page: pages,
            frame: layout,
            tabs,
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
        locale: 'layout',
      },
      function AppFrame({
        signal,
        usePage,
        useFrame,
        useTabs,
        renderSlot,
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
        const active = usePage((value) => value);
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
              css.app!,
              frame.mobile && css['navigation-drawer']!,
              !frame.mobile && !frame.desktopSidebar && css['sidebar-collapsed']!,
              frame.panelOpen && css['right-open']!,
              frame.floating && css['panel-drawer']!,
              frame.resizing && css.resizing!,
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
              className={sidebarModal ? `${css.sidebar!} ${css.open!}` : css.sidebar!}
              aria-label={t('conversations')}
              role={sidebarModal ? 'dialog' : undefined}
              aria-modal={sidebarModal || undefined}
              inert={panelModal || (frame.mobile && !frame.drawer)}
            >
              <div
                id="sidebarResize"
                className={css['panel-resize']!}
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
              <div className={css['sidebar-top']!}>
                <div className={css.brand!}>
                  <img src="/logo.svg" width="28" height="28" alt="" />
                  <span>mini-harness</span>
                </div>
                <Button
                  id="sidebarClose"
                  icon="close"
                  label={t('closeNavigation')}
                  hidden={!frame.mobile}
                  onClick={() => closeDrawer()}
                />
              </div>
              <div id="sidebarPrimary">{renderSlot('sidebar.primary', {})}</div>
              <div id="sidebarExtensions" className={css.sidebarExtensions!}>
                {renderSlot('sidebar.actions', {})}
              </div>
              <div id="navigationSlot" className={css.navigationSlot!}>
                {renderSlot('sidebar.navigation', {})}
              </div>
              <div className={css['sidebar-bottom']!} id="sidebarFooter">
                {renderSlot('sidebar.footer', {})}
              </div>
            </aside>
            <button
              id="overlay"
              className={css.overlay!}
              type="button"
              aria-label={t(panelModal ? 'dismissPanel' : 'closeNavigation')}
              tabIndex={-1}
              hidden={!frame.modal}
              onClick={dismiss}
            />
            <main className={css.main!} id="main" inert={frame.modal !== undefined}>
              <header className={css.topbar!}>
                <Button
                  id="sidebarOpen"
                  className={css.sidebarOpen!}
                  icon="menu"
                  label={t('toggleNavigation')}
                  aria-controls="sidebar"
                  aria-expanded={frame.mobile ? frame.drawer : frame.desktopSidebar}
                  onClick={toggleSidebar}
                />
                <div className={css['title-block']!} id="titleBlock" hidden={active !== undefined}>
                  {renderSlot('header.title', {})}
                  <div className={css['header-meta']!} id="headerMeta">
                    <div className={css['header-context']!} id="headerContext">
                      {renderSlot('header.context', {})}
                    </div>
                    <div id="headerActions" className={css.headerActions!}>
                      {renderSlot('header.actions', {})}
                    </div>
                  </div>
                </div>
                <Button
                  id="inspectorOpen"
                  className={css.inspectorOpen!}
                  icon="panel-right"
                  label={t('openPanel')}
                  aria-controls="inspector"
                  aria-expanded={frame.panelOpen}
                  onClick={() => {
                    if (!signal.aborted) togglePanel();
                  }}
                />
              </header>
              <div id="mainSlot" className={css.mainSlot!} data-page={active === undefined ? undefined : ''}>
                {renderSlot('main', {}, { entryKey: active ?? MAIN_CONVERSATION_KEY })}
              </div>
            </main>
            <aside
              id="inspector"
              className={css['right-panel']!}
              aria-label={t('workspacePanel')}
              role={panelModal ? 'dialog' : undefined}
              aria-modal={panelModal || undefined}
              inert={!frame.panelOpen}
            >
              <div
                id="panelResize"
                className={css['panel-resize']!}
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
                renderSlot={renderSlot}
                select={selectTab}
                closeTab={closeTab}
                closePanel={closePanel}
                t={t}
                text={text}
              />
              <RightTabsBody state={panel} renderSlot={renderSlot} t={t} text={text} />
            </aside>
            <div id="dialogSlot" className={css.dialogSlot!}>
              {renderSlot('dialog.root', {})}
            </div>
          </div>
        );
      },
    ),
  );
}

export default {
  inject: ['miniSlots', 'locale'],
  provide: ['miniLayout', 'miniPages', 'miniTabs', 'miniDialogs'],
  apply: setup,
};
