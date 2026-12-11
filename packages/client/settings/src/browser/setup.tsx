import './style.css';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useId, useLayoutEffect, useRef } from 'react';
import type { Context } from 'mini-harness/cordis';
import { Button, openModal, Icon } from '@mini-harness/ui-components';
import type { FactoryViewProps, SlotProps, SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import { en, zh } from './locale.ts';
import type {} from './api.ts';

interface DialogState {
  selected: string | undefined;
  detail: boolean;
  lifetime: AbortController;
}
function setup(ctx: Context) {
  ctx.locale.register('settings', { en, zh });
  const slots = ctx.miniSlots;
  const { subscribe, notify } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  let state: { dialog: DialogState | undefined; completed: ReadonlySet<string>; step: string | undefined } = {
    dialog: undefined,
    completed: new Set(),
    step: undefined,
  };
  const source = { getSnapshot: () => state, subscribe };
  function update(dialog: DialogState | undefined) {
    state = { ...state, dialog };
    notify();
  }
  function open(id?: string) {
    update({
      selected: id,
      detail: id !== undefined,
      lifetime: state.dialog?.lifetime ?? new AbortController(),
    });
  }
  function close() {
    state.dialog?.lifetime.abort();
    update(undefined);
  }
  function openOnboarding(step: string) {
    state = { ...state, step };
    notify();
  }
  function complete(step: string) {
    state = { ...state, step: undefined, completed: new Set([...state.completed, step]) };
    notify();
  }
  ctx.provide('miniSettings', { open });
  slots.registerFactory(
    'settings.section.view',
    function Section({ id, close, signal }: FactoryViewProps<'settings.section.view'>) {
      return <Slot name="settings.section" only={id} signal={signal} owner={{ close }} />;
    },
    { scope: 'root', slots: {}, children: { 'settings.section': { kind: 'list', scope: 'root' } } },
  );
  const Sidebar = slots.bind(
    (_owner: Observable<SlotProps<'sidebar.settings'>>) => ({
      hooks: { state: source },
      openSettings: (id?: string) => {
        ctx.miniLayout.closeDrawer();
        open(id);
      },
      openOnboarding,
    }),
    'settings',
  )(function SettingsLauncher({ wide, useState, openSettings, openOnboarding, t }) {
    const settingsOpen = useState((value) => value.dialog !== undefined);
    return (
      <>
        <div className="settings-notice-row" hidden={!wide}>
          <div className="settings-notice">
            <Slot name="settings.notice" owner={{ openSettings }} />
          </div>
        </div>
        <Slot name="settings.launcher.notifications" owner={{ active: !settingsOpen, openSettings }} />
        <Slot name="settings.launcher" owner={{ wide, settingsOpen, openSettings, openOnboarding }} />
        <Button
          className="ui-nav-action"
          variant="quiet"
          aria-label={t('settings')}
          onClick={() => openSettings()}
        >
          <Slot
            name="settings.trigger"
            owner={{ wide }}
            fallback={
              <>
                <Icon name="settings" />
                <span className="ui-nav-label ui-truncate">{t('settings')}</span>
              </>
            }
          />
        </Button>
      </>
    );
  });
  slots.register('sidebar.settings', Sidebar, {
    children: {
      'settings.launcher': { kind: 'single', scope: 'root' },
      'settings.launcher.notifications': { kind: 'single', scope: 'root' },
      'settings.notice': { kind: 'single', scope: 'root' },
      'settings.trigger': { kind: 'single', scope: 'root' },
    },
  });
  const Dialog = slots.bind(
    (_owner: Observable<SlotViewProps<'root'>>) => ({
      hooks: {
        state: source,
        sections: slots.outlet('settings.section'),
        steps: slots.outlet('settings.onboarding'),
      },
      Section: slots.factory('settings.section.view'),
      close,
      update,
      open,
      complete,
    }),
    'settings',
  )(function SettingsDialog({
    useState,
    useSections,
    useSteps,
    Section,
    close,
    update,
    open,
    complete,
    t,
    text,
  }) {
    const state = useState((value) => value);
    const current = state.dialog;
    const sections = useSections((value) => value);
    const steps = useSteps((value) => value);
    const step =
      steps.find(({ identity }) => identity === state.step) ??
      steps.find(({ identity }) => !state.completed.has(identity));
    const dialog = useRef<HTMLDialogElement>(null);
    const back = useRef<HTMLButtonElement>(null);
    const navigation = useRef<HTMLElement>(null);
    const content = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
      if (current) return openModal(dialog.current!);
    }, [current?.lifetime]);
    useLayoutEffect(() => {
      if (content.current) content.current.scrollTop = 0;
    }, [current?.selected]);
    const active = sections.some(({ identity }) => identity === current?.selected)
      ? current?.selected
      : sections[0]?.identity;
    return (
      <>
        {step && (
          <Slot
            name="settings.onboarding"
            only={step.identity}
            owner={{
              stepId: step.identity,
              explicit: state.step === step.identity,
              complete: () => complete(step.identity),
              openSection: open,
            }}
          />
        )}
        {current && (
          <dialog
            id="settingsPanel"
            className="settings-panel"
            aria-labelledby="settingsTitle"
            ref={dialog}
            onClose={() => {
              if (!dialog.current!.open) close();
            }}
          >
            <header className="ui-dialog-header">
              <h2 id="settingsTitle">
                <Slot name="settings.header" fallback={t('settings')} />
              </h2>
              <Slot name="settings.action" />
              <button
                id="settingsClose"
                aria-labelledby="settingsCloseLabel"
                className="icon-button"
                type="button"
                onClick={() => dialog.current?.close()}
              >
                <Icon name="close" />
                <span id="settingsCloseLabel" hidden>
                  <Slot name="settings.close" fallback={t('closeSettings')} />
                </span>
              </button>
            </header>
            <div className={current.detail ? 'settings-body settings-detail' : 'settings-body'}>
              <nav className="settings-nav" aria-label={t('settingsSections')} ref={navigation}>
                {sections.map(({ identity, metadata }) => (
                  <button
                    key={identity}
                    type="button"
                    className="link-button"
                    aria-current={identity === active ? 'page' : undefined}
                    onClick={() => {
                      update({ ...current, selected: identity, detail: true });
                      requestAnimationFrame(() => back.current?.focus());
                    }}
                  >
                    <Slot
                      name="settings.section.icon"
                      only={identity}
                      owner={{ size: 18, active: identity === active }}
                      fallback={<Icon name={metadata.icon ?? 'plugin'} />}
                    />
                    <span className="ui-truncate">{text(metadata.title)}</span>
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
                    update({ ...current, detail: false });
                    requestAnimationFrame(() =>
                      navigation.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus(),
                    );
                  }}
                >
                  <Icon name="chevron" />
                  {t('allSettings')}
                </button>
                <div className="settings-scroll settings-sections" ref={content}>
                  {sections.map(({ identity, metadata }) => (
                    <section key={identity} hidden={identity !== active}>
                      <h3>{text(metadata.title)}</h3>
                      <div className="settings-contributions">
                        <Section id={identity} close={close} signal={current.lifetime.signal} />
                      </div>
                    </section>
                  ))}
                </div>
              </div>
            </div>
          </dialog>
        )}
      </>
    );
  });
  slots.register('shell.overlay', Dialog, {
    id: 'settings',
    children: {
      'settings.header': { kind: 'single', scope: 'root' },
      'settings.action': { kind: 'list', scope: 'root' },
      'settings.close': { kind: 'single', scope: 'root' },
      'settings.section.icon': { kind: 'list', scope: 'root' },
      'settings.onboarding': { kind: 'list', scope: 'root' },
    },
  });
  slots.register(
    'settings.section',
    slots.bind(
      (_owner: Observable<SlotProps<'settings.section'>>) => ({
        hooks: { groups: slots.outlet('settings.general.group') },
      }),
      'settings',
    )(function General({ useGroups, text }) {
      const groups = useGroups((value) => value);
      const prefix = useId();
      return (
        <>
          {groups.map(({ id, identity, metadata }) => (
            <section key={identity} className="ui-card settings-group" aria-labelledby={prefix + '-' + id}>
              <h4 id={prefix + '-' + id}>{text(metadata.title)}</h4>
              <div className="settings-group-content">
                <Slot name="settings.general.group" only={identity} />
              </div>
            </section>
          ))}
          <Slot name="settings.general.item" />
        </>
      );
    }),
    {
      id: 'general',
      order: 10,
      metadata: { title: { en: 'General', zh: '通用' }, icon: 'settings' },
      children: {
        'settings.general.group': { kind: 'list', scope: 'root' },
        'settings.general.item': { kind: 'list', scope: 'root' },
      },
    },
  );
  for (const [id, order] of (['display', 'interaction', 'notifications', 'data', 'updates'] as const).map(
    (id, index) => [id, index] as const,
  )) {
    const name = `settings.general.group.${id}.item` as
      | 'settings.general.group.display.item'
      | 'settings.general.group.interaction.item'
      | 'settings.general.group.notifications.item'
      | 'settings.general.group.data.item'
      | 'settings.general.group.updates.item';
    const Group = function Group() {
      return <Slot name={name} />;
    };
    slots.register('settings.general.group', Group, {
      id,
      order,
      metadata: { title: { en: en[id], zh: zh[id] } },
      children: { [name]: { kind: 'list', scope: 'root' } },
    });
  }
  ctx.effect(() => () => state.dialog?.lifetime.abort());
}
export default { inject: ['miniLayout', 'miniSlots', 'locale'], provide: ['miniSettings'], apply: setup };
