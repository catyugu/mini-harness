import './style.css';
import { ViewBoundary } from '@mini-harness/ui-slots/browser/slot';
import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { Service, type Context } from 'mini-harness/cordis';
import { Button, closeOnBackdrop, Icon, IconButton } from '@mini-harness/ui-components';
import { SettingsRegistry } from './registry.ts';
import type { SettingsContribution, SettingsContext } from './api.ts';

interface DialogState {
  selected: string | undefined;
  detail: boolean;
  lifetime: AbortController;
}

function SettingsControl({
  View,
  context,
  signal,
}: {
  View: SettingsContribution['View'];
  context: SettingsContext;
  signal: AbortSignal;
}) {
  const own = useMemo(() => AbortSignal.any([context.signal, signal]), [context.signal, signal]);
  return <View {...context} signal={own} />;
}

function setup(ctx: Context) {
  const registry = Service.track(new SettingsRegistry(ctx));
  ctx.provide('miniSettingsRegistry', registry);
  ctx.miniSettingsRegistry.registerSection({ id: 'general', title: 'General', icon: 'settings', order: 10 });
  const layout = ctx.miniLayout;
  const events = new EventTarget();
  let state: DialogState | undefined;
  const read = () => state;
  const subscribe = (notify: () => void) => {
    events.addEventListener('change', notify);
    return () => events.removeEventListener('change', notify);
  };
  function update(next?: DialogState) {
    state = next;
    events.dispatchEvent(new Event('change'));
  }
  const settings = {
    open(id?: string) {
      const selected = registry.getSnapshot().some(({ section }) => section.id === id) ? id : undefined;
      update({
        selected,
        detail: selected !== undefined,
        lifetime: state?.lifetime ?? new AbortController(),
      });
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

  function SettingsDialog({ selected, detail, lifetime }: DialogState) {
    const groups = useSyncExternalStore(registry.subscribe, registry.getSnapshot);
    const active = groups.some(({ section }) => section.id === selected) ? selected : groups[0]?.section.id;
    const dialog = useRef<HTMLDialogElement>(null);
    const back = useRef<HTMLButtonElement>(null);
    const nav = useRef<HTMLElement>(null);
    const sections = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
      sections.current!.scrollTop = 0;
    }, [selected]);

    useLayoutEffect(() => {
      const node = dialog.current!;
      closeOnBackdrop(node);
      node.showModal();
      return () => node.close();
    }, []);

    return (
      <dialog
        id="settingsPanel"
        className="settings-panel"
        aria-labelledby="settingsTitle"
        ref={dialog}
        onClose={() => {
          if (dialog.current!.open || state?.lifetime !== lifetime) return;
          lifetime.abort();
          update();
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
                  update({ lifetime, selected: section.id, detail: true });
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
                update({ lifetime, selected, detail: false });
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
                        <SettingsControl View={View} context={context} signal={lifetime.signal} />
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
  }

  ctx.miniSlots.register(
    'dialog.root',
    function SettingsView() {
      const current = useSyncExternalStore(subscribe, read);
      return current && <SettingsDialog {...current} />;
    },
    { key: 'settings' },
  );
  ctx.effect(() => () => state?.lifetime.abort());
}

export default {
  inject: ['miniLayout', 'miniSlots'],
  provide: ['miniSettings', 'miniSettingsRegistry'],
  apply: setup,
};
