import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Service, type Context } from 'mini-harness/cordis';
import { Button, closeOnBackdrop, Icon, IconButton } from '@mini-harness/ui-components';
import { SettingsRegistry } from './registry.ts';

function SettingBody({ node }: { node: HTMLElement }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current!.append(node);
    return () => node.remove();
  }, [node]);
  return <div ref={ref} className="slot-portal" />;
}

function setup(ctx: Context) {
  const registry = Service.track(new SettingsRegistry(ctx));
  ctx.provide('miniSettingsRegistry', registry);
  ctx.miniSettingsRegistry.registerSection({ id: 'general', title: 'General', icon: 'settings', order: 10 });
  const layout = ctx.miniLayout;
  const events = new EventTarget();
  let request: { id?: string } | undefined;
  const selectRequest = () => request;
  const subscribeRequest = (notify: () => void) => {
    events.addEventListener('open', notify);
    return () => events.removeEventListener('open', notify);
  };
  const settings = {
    open(id?: string) {
      request = { id };
      events.dispatchEvent(new Event('open'));
    },
    onClose(listener: () => void, signal: AbortSignal) {
      events.addEventListener('close', listener, { signal });
    },
  };
  ctx.provide('miniSettings', settings);

  ctx.miniSlots.registerView(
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

  ctx.miniSlots.registerView(
    'dialog.root',
    function SettingsDialog() {
      const groups = useSyncExternalStore(registry.subscribe, registry.getSnapshot);
      const open = useSyncExternalStore(subscribeRequest, selectRequest);
      const [selected, setSelected] = useState<string>();
      const [detail, setDetail] = useState(false);
      const active = groups.some(({ section }) => section.id === selected) ? selected : groups[0]?.section.id;
      const dialog = useRef<HTMLDialogElement>(null);
      const back = useRef<HTMLButtonElement>(null);
      const nav = useRef<HTMLElement>(null);
      const sections = useRef<HTMLDivElement>(null);
      const handled = useRef<typeof open>(undefined);

      useLayoutEffect(() => {
        const node = dialog.current!;
        if (!node.open && open && handled.current !== open) node.showModal();
        if (open && handled.current !== open) {
          handled.current = open;
          const key = groups.some(({ section }) => section.id === open.id) ? open.id : undefined;
          setSelected(key);
          setDetail(key !== undefined);
          if (sections.current) sections.current.scrollTop = 0;
        }
      }, [open, groups]);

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
          onClose={() => events.dispatchEvent(new Event('close'))}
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
                    setSelected(section.id);
                    setDetail(true);
                    if (sections.current) sections.current.scrollTop = 0;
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
                  setDetail(false);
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
                      {entries.map(({ key, node }) => (
                        <SettingBody key={key} node={node} />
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
