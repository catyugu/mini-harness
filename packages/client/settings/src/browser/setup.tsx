import './style.css';
import { useLayoutEffect, useRef } from 'react';
import type { Context } from 'mini-harness/cordis';
import { Button, openModal, Icon } from '@mini-harness/ui-components';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import { en, zh } from './locale.ts';

interface DialogState {
  selected: string | undefined;
  detail: boolean;
  lifetime: AbortController;
}

function setup(ctx: Context) {
  ctx.locale.register('settings', { en, zh });
  const sections = ctx.miniSlots.declare('settings.section', 'keyed');
  ctx.miniSlots.declare('settings.general.item', 'list');
  const { subscribe, notify } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  let state: DialogState | undefined;
  const source = {
    getSnapshot: () => state,
    subscribe,
  };
  function update(next?: DialogState) {
    state = next;
    notify();
  }
  function open(id?: string) {
    const selected = sections.getSnapshot().some((entry) => entry.key === id && entry.metadata !== undefined) ? id : undefined;
    update({ selected, detail: selected !== undefined, lifetime: state?.lifetime ?? new AbortController() });
  }
  function close(lifetime: AbortController) {
    if (state?.lifetime !== lifetime) return;
    lifetime.abort();
    update();
  }
  ctx.provide('miniSettings', { open });
  ctx.miniSlots.register(
    'settings.section',
    ({ renderSlot }) => renderSlot('settings.general.item', {}),
    {
      key: 'general',
      metadata: { title: { en: 'General', zh: '通用' }, icon: 'settings' },
      order: 10,
      children: ['settings.general.item'],
    },
  );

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
    function SettingsDialog({ useDialog, useSections, close, update, renderSlot, t, text }) {
      const current = useDialog((value) => value);
      const groups = useSections((value) => value).flatMap(({ key, metadata }) =>
        metadata ? [{ id: key, ...metadata }] : [],
      );
      const dialog = useRef<HTMLDialogElement>(null);
      const back = useRef<HTMLButtonElement>(null);
      const navigation = useRef<HTMLElement>(null);
      const content = useRef<HTMLDivElement>(null);
      useLayoutEffect(() => {
        if (!current) return;
        return openModal(dialog.current!);
      }, [current?.lifetime]);
      useLayoutEffect(() => {
        if (content.current) content.current.scrollTop = 0;
      }, [current?.selected]);
      if (!current) return null;
      const { selected, detail, lifetime } = current;
      const active = groups.some((section) => section.id === selected) ? selected : groups[0]?.id;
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
            <Button
              id="settingsClose"
              icon="close"
              label={t('closeSettings')}
              onClick={() => dialog.current?.close()}
            />
          </header>
          <div className={detail ? 'settings-body settings-detail' : 'settings-body'}>
            <nav className="settings-nav" aria-label={t('settingsSections')} ref={navigation}>
              {groups.map((section) => (
                <Button
                  variant="quiet"
                  className="ui-nav-action"
                  key={section.id}
                  aria-current={section.id === active ? 'page' : undefined}
                  onClick={() => {
                    update({ lifetime, selected: section.id, detail: true });
                    requestAnimationFrame(() => back.current?.focus());
                  }}
                >
                  <Icon name={section.icon ?? 'plugin'} />
                  <span className="ui-truncate">{text(section.title)}</span>
                </Button>
              ))}
            </nav>
            <div className="settings-content">
              <Button
                variant="quiet"
                data-size="compact"
                id="settingsBack"
                ref={back}
                className="settings-back"
                onClick={() => {
                  update({ lifetime, selected, detail: false });
                  requestAnimationFrame(() =>
                    navigation.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus(),
                  );
                }}
              >
                <Icon name="chevron" /> {t('allSettings')}
              </Button>
              <div className="settings-scroll settings-sections" ref={content}>
                {groups.map((section) => (
                  <section key={section.id} hidden={section.id !== active}>
                    <h3>{text(section.title)}</h3>
                    <div className="settings-contributions">
                      {renderSlot('settings.section', {}, { entryKey: section.id, signal: lifetime.signal })}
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
    children: ['settings.section'],
  });
  ctx.effect(() => () => state?.lifetime.abort());
}

export default { inject: ['miniLayout', 'miniSlots', 'locale'], provide: ['miniSettings'], apply: setup };
