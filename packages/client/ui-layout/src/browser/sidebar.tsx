import { useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { FactoryViewProps, SlotProps } from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { Button, IconButton, usePopover } from '@mini-harness/ui-components';
import type { createLayout } from './layout.ts';

const placement = {};

export function registerSidebar(ctx: Context, layout: ReturnType<typeof createLayout>) {
  const { miniSlots: slots, miniPages: pages } = ctx;
  slots.registerFactory(
    'sidebar.panel.icon',
    function PanelIcon({ id, size, active }: FactoryViewProps<'sidebar.panel.icon'>) {
      return <Slot name="sidebar.panellist" only={id} owner={{ size, active }} />;
    },
    { scope: 'root', slots: {}, children: { 'sidebar.panellist': { kind: 'list', scope: 'root' } } },
  );
  slots.registerFactory(
    'sidebar.panel.trailing',
    function PanelTrailing({ id, wide, active }: FactoryViewProps<'sidebar.panel.trailing'>) {
      return <Slot name="sidebar.panellist.trailing" only={id} owner={{ wide, active }} />;
    },
    { scope: 'root', slots: {}, children: { 'sidebar.panellist.trailing': { kind: 'list', scope: 'root' } } },
  );
  const Sidebar = slots.bind(
    (_owner: Observable<SlotProps<'sidebar'>>) => ({
      hooks: {
        pages,
        frame: layout,
        panels: slots.outlet('sidebar.panellist'),
        session: slots.outlet('sidebar.session'),
        actions: slots.outlet('sidebar.panellist.actions'),
      },
      Icon: slots.factory('sidebar.panel.icon'),
      Trailing: slots.factory('sidebar.panel.trailing'),
      open: pages.open,
      close: layout.closeDrawer,
      expand: () => {
        const value = layout.getSnapshot();
        if (value.mobile ? !value.drawer : !value.desktopSidebar) layout.toggleSidebar();
      },
    }),
    function Sidebar({
      signal,
      wide,
      usePages,
      useFrame,
      usePanels,
      useSession,
      useActions,
      Icon,
      Trailing,
      open,
      close,
      expand,
      t,
      text,
    }) {
      const page = usePages((value) => value);
      const mobile = useFrame((value) => value.mobile);
      const panels = usePanels((value) => value);
      const hasSession = useSession((value) => value.length > 0);
      const hasActions = useActions((value) => value.length > 0);
      const [unpinned, setUnpinned] = useState<ReadonlySet<string>>(new Set());
      const menu = usePopover(signal, placement);
      const entries = panels.map(({ identity, metadata }) => ({
        id: identity,
        title: metadata.title,
        active: page === identity,
        pinned: !unpinned.has(identity),
      }));
      return (
        <>
          <div className="sidebar-top">
            <div className="brand">
              <Slot
                name="sidebar.brand.mark"
                owner={{ size: 28 }}
                fallback={<img src="/logo.svg" width="28" height="28" alt="" />}
              />
              <Slot name="sidebar.brand.name" fallback={<span>mini-harness</span>} />
            </div>
            <IconButton
              id="sidebarClose"
              name="close"
              label={t('closeNavigation')}
              hidden={!mobile}
              onClick={() => close()}
            />
          </div>
          <div id="sidebarPrimary">
            {hasSession && (
              <Slot name="sidebar.session.action" owner={{ wide }}>
                <Slot name="sidebar.session" owner={{ wide }} />
              </Slot>
            )}
          </div>
          <div id="sidebarExtensions">
            {panels
              .filter(({ identity }) => !unpinned.has(identity))
              .map(({ identity, metadata }) => (
                <Button
                  key={identity}
                  variant="quiet"
                  className="ui-nav-action"
                  aria-label={text(metadata.label ?? metadata.title)}
                  aria-current={page === identity ? 'page' : undefined}
                  onClick={() => open(identity)}
                >
                  <Icon id={identity} size={18} active={page === identity} />
                  <span className="ui-nav-label ui-truncate">{text(metadata.title)}</span>
                  <Trailing id={identity} wide={wide} active={page === identity} />
                </Button>
              ))}
            <>
              <IconButton
                ref={menu.trigger}
                hidden={!hasActions}
                name="ellipsis"
                label={t('panelActions')}
                aria-haspopup="menu"
                onClick={() => menu.show()}
              />
              <div ref={menu.panel} popover="auto" role="menu" className="ui-popover">
                <Slot
                  name="sidebar.panellist.actions"
                  owner={{
                    entries,
                    open,
                    setPinned: (id, pinned) => {
                      setUnpinned((previous) => {
                        const next = new Set(previous);
                        if (pinned) next.delete(id);
                        else next.add(id);
                        return next;
                      });
                    },
                    dismiss: menu.hide,
                  }}
                />
              </div>
            </>
          </div>
          <div id="navigationSlot">
            <Slot name="sidebar.workspaces" owner={{ wide, expandSidebar: expand }} />
          </div>
          <div className="sidebar-bottom" id="sidebarFooter">
            <Slot name="sidebar.settings" owner={{ wide }} />
            <Slot name="sidebar.footer.action" owner={{ wide }} />
          </div>
        </>
      );
    },
    'layout',
  );
  slots.register('sidebar', Sidebar, {
    children: {
      'sidebar.brand.mark': { kind: 'single', scope: 'root' },
      'sidebar.brand.name': { kind: 'single', scope: 'root' },
      'sidebar.session': { kind: 'single', scope: 'root' },
      'sidebar.session.action': { kind: 'hoc', scope: 'root' },
      'sidebar.panellist.actions': { kind: 'list', scope: 'root' },
      'sidebar.workspaces': { kind: 'single', scope: 'root' },
      'sidebar.settings': { kind: 'single', scope: 'root' },
      'sidebar.footer.action': { kind: 'list', scope: 'root' },
    },
  });
}
