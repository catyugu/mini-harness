import './style.css';
import { useCallback, useLayoutEffect, useRef } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { PluginIcon } from '@mini-harness/plugin-api/descriptor';
import { Button, openModal, Icon } from '@mini-harness/ui-primitives';
import type { FactoryComponentPropsOf, SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import { en, zh } from './locale.ts';

interface DialogState {
  selected: string | undefined;
  detail: boolean;
}

function setup(ctx: Context) {
  ctx.locale.register('settings', { en, zh });
  const { miniSlots: slots, locale } = ctx;
  slots.registerFactory(
    'settings.section.view',
    function SettingsSectionView({
      id,
      close,
      renderSlot,
    }: FactoryComponentPropsOf<'settings.section.view'>) {
      return renderSlot('settings.section', { close }, { only: id });
    },
    { children: { 'settings.section': { kind: 'list' } } },
  );
  const sections = slots.outlet('settings.section');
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

  type NavigationRow = { id: string; label: string; icon: PluginIcon };
  let entries = sections.getSnapshot();
  let revision = -1;
  let rows: readonly NavigationRow[] = [];
  const navigationRows = {
    getSnapshot() {
      const nextEntries = sections.getSnapshot();
      const nextRevision = locale.getSnapshot().revision;
      if (entries !== nextEntries || revision !== nextRevision) {
        entries = nextEntries;
        revision = nextRevision;
        rows = entries.map(({ key, label, metadata }) => ({
          id: key,
          label: locale.resolveText(label ?? key),
          icon: metadata?.icon ?? 'plugin',
        }));
      }
      return rows;
    },
    subscribe(listener: () => void) {
      const offSections = sections.subscribe(listener);
      const offLocale = locale.subscribe(listener);
      return () => {
        offSections();
        offLocale();
      };
    },
  };
  function open(id?: string) {
    const rows = navigationRows.getSnapshot();
    const requested = rows.find((row) => row.id === id);
    update({ selected: requested?.id ?? rows[0]?.id, detail: requested !== undefined });
  }
  ctx.provide('miniSettings', { open });
  slots.register('settings.section', ({ renderSlot }) => renderSlot('settings.general.item', {}), {
    id: 'general',
    label: { en: 'General', zh: '通用' },
    metadata: { icon: 'settings' },
    order: 10,
    children: { 'settings.general.item': { kind: 'list' } },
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
  ctx.miniSlots.register('sidebar.footer', Launcher, { id: 'settings' });

  const Dialog = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({ hooks: { dialog: source, navigationRows }, update }),
    function SettingsDialog({ useDialog, useNavigationRows, update, renderFactorySlot, t }) {
      const current = useDialog((value) => value);
      const rows = useNavigationRows((value) => value);
      const active = rows.find((row) => row.id === current?.selected) ?? rows[0];
      const open = current !== undefined;
      const dialog = useRef<HTMLDialogElement>(null);
      const back = useRef<HTMLButtonElement>(null);
      const navigation = useRef<HTMLElement>(null);
      const content = useRef<HTMLDivElement>(null);
      const close = useCallback(() => dialog.current?.close(), []);
      useLayoutEffect(() => {
        if (open) return openModal(dialog.current!);
      }, [open]);
      useLayoutEffect(() => {
        if (content.current) content.current.scrollTop = 0;
      }, [open, active?.id]);
      useLayoutEffect(() => {
        const panel = dialog.current;
        if (!panel?.open || panel.contains(document.activeElement)) return;
        back.current?.focus();
        if (document.activeElement !== back.current)
          navigation.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
      }, [active]);
      if (!current) return null;
      const { selected, detail } = current;
      return (
        <dialog
          id="settingsPanel"
          className="settings-panel"
          aria-labelledby="settingsTitle"
          ref={dialog}
          onClose={() => {
            if (!dialog.current!.open) update();
          }}
        >
          <header className="ui-dialog-header">
            <h2 id="settingsTitle">{t('settings')}</h2>
            <Button id="settingsClose" icon="close" label={t('closeSettings')} onClick={close} />
          </header>
          <div className={detail ? 'settings-body settings-detail' : 'settings-body'}>
            <nav className="settings-nav" aria-label={t('settingsSections')} ref={navigation}>
              {rows.map((section) => (
                <Button
                  variant="quiet"
                  className="ui-nav-action"
                  key={section.id}
                  aria-current={section.id === active?.id ? 'page' : undefined}
                  onClick={() => {
                    update({ selected: section.id, detail: true });
                    requestAnimationFrame(() => back.current?.focus());
                  }}
                >
                  <Icon name={section.icon} />
                  <span className="ui-truncate">{section.label}</span>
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
                  update({ selected, detail: false });
                  requestAnimationFrame(() =>
                    navigation.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus(),
                  );
                }}
              >
                <Icon name="chevron" /> {t('allSettings')}
              </Button>
              <div className="settings-scroll settings-sections" ref={content}>
                {active && (
                  <section key={active.id}>
                    <h3>{active.label}</h3>
                    <div className="settings-contributions">
                      {renderFactorySlot('settings.section.view', { id: active.id, close })}
                    </div>
                  </section>
                )}
              </div>
            </div>
          </div>
        </dialog>
      );
    },
    'settings',
  );
  slots.register('dialog.root', Dialog, { id: 'settings' });
}

export default { inject: ['miniLayout', 'miniSlots', 'locale'], provide: ['miniSettings'], apply: setup };
