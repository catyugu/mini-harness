import { ViewBoundary } from '@mini-harness/ui-slots/browser/slot';
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { Service, type Context } from 'mini-harness/cordis';
import { Button, closeOnBackdrop, Icon, IconButton } from '@mini-harness/ui-components';
import { SettingsRegistry } from './registry.ts';

function setup(ctx: Context) {
  const registry = Service.track(new SettingsRegistry(ctx));
  ctx.provide('miniSettingsRegistry', registry);
  ctx.miniSettingsRegistry.registerSection({ id: 'general', title: 'General', icon: 'settings', order: 10 });
  const layout = ctx.miniLayout;
  const events = new EventTarget();
  let state: { open: boolean; selected?: string; detail: boolean } = { open: false, detail: false };
  const read = () => state;
  const subscribe = (notify: () => void) => {
    events.addEventListener('change', notify);
    return () => events.removeEventListener('change', notify);
  };
  function update(next: typeof state) {
    state = next;
    events.dispatchEvent(new Event('change'));
  }
  const settings = {
    open(id?: string) {
      const selected = registry.getSnapshot().some(({ section }) => section.id === id) ? id : undefined;
      update({ open: true, selected, detail: selected !== undefined });
    },
    onClose(listener: () => void, signal: AbortSignal) {
      events.addEventListener('close', listener, { signal });
    },
  };
  ctx.provide('miniSettings', settings);

  ctx.miniSlots.register(
    'sidebar.footer',
    function SettingsLauncher({ signal }) {
      return (
        <Button
          className="ui-nav-action"
          variant="quiet"
          aria-label="Settings"
          onClick={() => {
            if (signal.aborted) return;
            layout.closeDrawer();
            settings.open();
          }}
        >
          <Icon name="settings" />
          <span className="ui-nav-label ui-truncate">Settings</span>
        </Button>
      );
    },
    { key: 'settings' },
  );

  ctx.miniSlots.register(
    'dialog.root',
    function SettingsDialog() {
      const groups = useSyncExternalStore(registry.subscribe, registry.getSnapshot);
      const { open, selected, detail } = useSyncExternalStore(subscribe, read);
      const active = groups.some(({ section }) => section.id === selected) ? selected : groups[0]?.section.id;
      const dialog = useRef<HTMLDialogElement>(null);
      const back = useRef<HTMLButtonElement>(null);
      const nav = useRef<HTMLElement>(null);
      const sections = useRef<HTMLDivElement>(null);

      useLayoutEffect(() => {
        const node = dialog.current!;
        if (open && !node.open) node.showModal();
        if (open) sections.current!.scrollTop = 0;
      }, [open, selected]);

      useLayoutEffect(() => {
        const node = dialog.current!;
        closeOnBackdrop(node);
        return () => node.close();
      }, []);

      return (
        <dialog
          id="settingsPanel"
          className="settings-panel"
          aria-labelledby="settingsTitle"
          ref={dialog}
          onClose={() => {
            if (dialog.current!.open) return;
            update({ ...state, open: false });
            events.dispatchEvent(new Event('close'));
          }}
        >
          <header className="ui-dialog-header">
            <h2 id="settingsTitle">Settings</h2>
            <IconButton
              id="settingsClose"
              name="close"
              label="Close settings"
              onClick={() => dialog.current?.close()}
            />
          </header>
          <div className={detail ? 'settings-body settings-detail' : 'settings-body'}>
            <nav className="settings-nav" aria-label="Settings sections" ref={nav}>
              {groups.map(({ section }) => (
                <button
                  key={section.id}
                  type="button"
                  className="link-button"
                  aria-current={section.id === active ? 'page' : undefined}
                  onClick={() => {
                    update({ open: true, selected: section.id, detail: true });
                    requestAnimationFrame(() => back.current?.focus());
                  }}
                >
                  <Icon name={section.icon ?? 'plugin'} />
                  <span className="ui-truncate">{section.title}</span>
                </button>
              ))}
            </nav>
            <div className="settings-content">
              <button
                id="settingsBack"
                ref={back}
                type="button"
                className="link-button settings-back"
                onClick={() => {
                  update({ ...state, detail: false });
                  requestAnimationFrame(() =>
                    nav.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus(),
                  );
                }}
              >
                <Icon name="chevron" /> All settings
              </button>
              <div className="settings-scroll settings-sections" ref={sections}>
                {groups.map(({ section, entries }) => (
                  <section key={section.id} hidden={section.id !== active}>
                    <h3>{section.title}</h3>
                    <div className="settings-contributions">
                      {entries.map(({ id, View, context }) => (
                        <ViewBoundary key={id}>
                          <View {...context} />
                        </ViewBoundary>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </div>
          </div>
        </dialog>
      );
    },
    { key: 'settings' },
  );
}

export default {
  inject: ['miniLayout', 'miniSlots'],
  provide: ['miniSettings', 'miniSettingsRegistry'],
  apply: setup,
};
