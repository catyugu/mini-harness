import './style.css';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useLayoutEffect, useRef } from 'react';
import { Service, type Context } from 'mini-harness/cordis';
import { Button, closeOnBackdrop, Icon, IconButton } from '@mini-harness/ui-components';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { SettingsSections } from './registry.ts';
import type { SettingsSection } from './api.ts';
import { en, zh } from './locale.ts';

interface DialogState {
  selected: string | undefined;
  detail: boolean;
  lifetime: AbortController;
}

function setup(ctx: Context) {
  ctx.locale.register('settings', { en, zh });
  const sections = new SettingsSections(ctx);
  const plugins = ctx.miniSlots.declare('settings.plugin', 'keyed');
  const listeners = new Set<() => void>();
  let state: DialogState | undefined;
  const source = {
    getSnapshot: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
  };
  function update(next?: DialogState) {
    state = next;
    for (const notify of listeners) {
      try {
        notify();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  }
  function open(id?: string) {
    const selected = sections.getSnapshot().some(({ section }) => section.id === id) ? id : undefined;
    update({ selected, detail: selected !== undefined, lifetime: state?.lifetime ?? new AbortController() });
  }
  function close(lifetime: AbortController) {
    if (state?.lifetime !== lifetime) return;
    lifetime.abort();
    update();
  }
  ctx.provide(
    'miniSettings',
    Service.track({
      sections,
      plugins,
      open,
      registerSection(section: SettingsSection) {
        sections.registerSection(Service.caller(this), section);
      },
    }),
  );
  ctx.miniSettings.registerSection({
    id: 'general',
    title: { en: 'General', zh: '通用' },
    icon: 'settings',
    order: 10,
  });

  const Launcher = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      open: () => {
        ctx.miniLayout.closeDrawer();
        open();
      },
    }),
    function SettingsLauncher({ open, t }) {
      return (
        <Button className="ui-nav-action" variant="quiet" aria-label={t('settings')} onClick={open}>
          <Icon name="settings" />
          <span className="ui-nav-label ui-truncate">{t('settings')}</span>
        </Button>
      );
    },
    'settings',
  );
  ctx.miniSlots.register('sidebar.footer', Launcher, { key: 'settings' });

  const Dialog = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({ hooks: { dialog: source, sections }, close, update }),
    function SettingsDialog({ useDialog, useSections, close, update, t, text }) {
      const current = useDialog((value) => value);
      const groups = useSections((value) => value);
      const dialog = useRef<HTMLDialogElement>(null);
      const back = useRef<HTMLButtonElement>(null);
      const navigation = useRef<HTMLElement>(null);
      const content = useRef<HTMLDivElement>(null);
      useLayoutEffect(() => {
        if (!current) return;
        const node = dialog.current!;
        closeOnBackdrop(node);
        node.showModal();
        return () => node.close();
      }, [current?.lifetime]);
      useLayoutEffect(() => {
        if (content.current) content.current.scrollTop = 0;
      }, [current?.selected]);
      if (!current) return null;
      const { selected, detail, lifetime } = current;
      const active = groups.some(({ section }) => section.id === selected) ? selected : groups[0]?.section.id;
      return (
        <dialog
          id="settingsPanel"
          className="settings-panel"
          aria-labelledby="settingsTitle"
          ref={dialog}
          onClose={() => {
            if (!dialog.current!.open) close(lifetime);
          }}
        >
          <header className="ui-dialog-header">
            <h2 id="settingsTitle">{t('settings')}</h2>
            <IconButton
              id="settingsClose"
              name="close"
              label={t('closeSettings')}
              onClick={() => dialog.current?.close()}
            />
          </header>
          <div className={detail ? 'settings-body settings-detail' : 'settings-body'}>
            <nav className="settings-nav" aria-label={t('settingsSections')} ref={navigation}>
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
                  <span className="ui-truncate">{text(section.title)}</span>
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
                    navigation.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus(),
                  );
                }}
              >
                <Icon name="chevron" /> {t('allSettings')}
              </button>
              <div className="settings-scroll settings-sections" ref={content}>
                {groups.map(({ section, outlet }) => (
                  <section key={section.id} hidden={section.id !== active}>
                    <h3>{text(section.title)}</h3>
                    <div className="settings-contributions">
                      <Slot outlet={outlet} signal={lifetime.signal} />
                    </div>
                  </section>
                ))}
              </div>
            </div>
          </div>
        </dialog>
      );
    },
    'settings',
  );
  ctx.miniSlots.register('dialog.root', Dialog, {
    key: 'settings',
    children: () => sections.getSnapshot().map(({ outlet }) => outlet.name),
  });
  ctx.effect(() => () => state?.lifetime.abort());
}

export default { inject: ['miniLayout', 'miniSlots', 'locale'], provide: ['miniSettings'], apply: setup };
