import './style.css';
import type { SlotComponentPropsOf, SlotViewProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { Fragment, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import type { Context } from 'mini-harness/cordis';
import type { PluginMetadata } from '@mini-harness/plugins/metadata';
import { pluginEndpoints } from '@mini-harness/plugins/endpoints';
import { patchSettings } from '@mini-harness/settings/endpoints';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import { Button, Icon, Switch } from '@mini-harness/ui-components';
import { en, zh } from './locale.ts';

const optional = (item: PluginMetadata) => !item.id.startsWith('core:');
interface ControlState {
  pending?: { id: string; enabled: boolean };
}
type Outcome = { kind: 'savedServer' | 'failedToStart' | 'error'; error: unknown } | null;
function outcomeText(value: Outcome, t: TranslateNS<'plugins'>, formatError: (error: unknown) => string) {
  if (!value) return '';
  const error = formatError(value.error);
  if (value.kind === 'error') return error;
  return t(value.kind, { error });
}

function Toggle({
  plugin,
  title,
  signal,
  pending,
  setEnabled,
  outcome,
}: {
  plugin: PluginMetadata;
  title: string;
  signal: AbortSignal;
  pending: ControlState['pending'];
  setEnabled(id: string, enabled: boolean, signal: AbortSignal): Promise<Outcome>;
  outcome(message: Outcome): void;
}) {
  return (
    <Switch
      name={plugin.id}
      label={title}
      aria-busy={pending?.id === plugin.id || undefined}
      disabled={Boolean(pending)}
      data-plugin-toggle={plugin.id}
      checked={pending?.id === plugin.id ? pending.enabled : plugin.state !== 'disabled'}
      onChange={async (checked) => {
        if (signal.aborted) return;
        outcome(null);
        const message = await setEnabled(plugin.id, checked, signal);
        if (!signal.aborted) outcome(message);
      }}
    />
  );
}

const setup = async (ctx: Context) => {
  ctx.locale.register('plugins', { en, zh });
  const { miniPages: pages, miniBrowserProfile: browserProfile } = ctx;
  const plugins = new RemoteStore(ctx.fiber.signal, () => remoteCall(ctx, pluginEndpoints.list, {}));
  await plugins.refresh();
  ctx.miniProjections.register('plugins', plugins);
  const notifications = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  let state: ControlState = {};
  const controls = {
    getSnapshot: () => state,
    subscribe: notifications.subscribe,
  };
  function publish(next: ControlState) {
    state = next;
    notifications.notify();
  }
  async function setEnabled(id: string, enabled: boolean, signal: AbortSignal): Promise<Outcome> {
    if (state.pending) return null;
    publish({ ...state, pending: { id, enabled } });
    try {
      // Runtime IDs include group ancestors; Profile patches address globally unique source IDs.
      const sourceId = id.split('/').at(-1)!;
      const profile = await remoteCall(
        ctx,
        patchSettings,
        { patches: [{ id: sourceId, disabled: !enabled }] },
        signal,
      );
      try {
        const [failed] = await Promise.all([browserProfile.apply(profile), plugins.refresh()]);
        if (failed.size) {
          const names = [...failed.keys()].join(', ');
          return {
            kind: 'savedServer',
            error: {
              en: en.browserFailed.replace('{plugins}', names),
              zh: zh.browserFailed.replace('{plugins}', names),
            },
          };
        }
      } catch (error) {
        return { kind: 'savedServer', error };
      }
      const error =
        browserProfile.failures.getSnapshot().get(id) ??
        plugins.getSnapshot().find((plugin) => plugin.id === id)?.error;
      return enabled && error ? { kind: 'failedToStart', error } : null;
    } catch (error) {
      return { kind: 'error', error };
    } finally {
      const { pending: _, ...next } = state;
      publish(next);
    }
  }

  const Builtins = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({ hooks: { plugins, controls }, setEnabled }),
    function Builtins({ signal, usePlugins, useControls, setEnabled, t, text, formatError }) {
      const snapshot = usePlugins((value) => value);
      const pending = useControls((value) => value.pending);
      const [status, setStatus] = useState<Outcome>(null);
      const builtin = snapshot.filter((plugin) => !plugin.external);
      return (
        <div className="builtin-plugins">
          <p className="hint catalog-status" role="status">
            {outcomeText(status, t, formatError)}
          </p>
          <div className="builtin-list">
            {[
              { id: 'optionalPlugins' as const, items: builtin.filter(optional), optional: true },
              {
                id: 'corePlugins' as const,
                items: builtin.filter((plugin) => !optional(plugin)),
                optional: false,
              },
            ].map((group) => (
              <div className="builtin-group" key={group.id}>
                <h4>{t(group.id)}</h4>
                {group.items.map((plugin) => (
                  <div className="builtin-row" key={plugin.id}>
                    <div>
                      <strong>{text(plugin.title)}</strong>
                      <small>
                        {plugin.id} · {text(plugin.description)}
                      </small>
                    </div>
                    {group.optional && (
                      <Toggle
                        plugin={plugin}
                        title={
                          snapshot.filter((entry) => text(entry.title) === text(plugin.title)).length > 1
                            ? text(plugin.title) + ' · ' + plugin.id
                            : text(plugin.title)
                        }
                        signal={signal}
                        pending={pending}
                        setEnabled={setEnabled}
                        outcome={setStatus}
                      />
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      );
    },
    'plugins',
  );

  const configuration = ctx.miniSlots.outlet('settings.plugin');
  const sections = ctx.miniSlots.outlet('settings.section');
  const Catalog = ctx.miniSlots.bind(
    (_owner: SlotComponentPropsOf<'main'>) => ({
      hooks: { plugins, controls, configuration, sections, failures: browserProfile.failures },
      setEnabled,
    }),
    function Catalog({
      active,
      signal,
      usePlugins,
      useControls,
      useConfiguration,
      useSections,
      useFailures,
      setEnabled,
      renderSlot,
      renderFactorySlot,
      t,
      text,
      formatError,
    }) {
      const snapshot = usePlugins((value) => value);
      const { pending } = useControls((value) => value);
      const failures = useFailures((value) => value);
      const views = useConfiguration((value) => value);
      const settings = useSections((value) => value);
      const [detail, setDetail] = useState<string>();
      const [status, setStatus] = useState<Outcome>(null);
      const close = useCallback(() => setDetail(undefined), []);
      const entry = snapshot.find(({ id }) => id === detail);
      const root = useRef<HTMLElement>(null);
      const back = useRef<HTMLButtonElement>(null);
      const previous = useRef<string>(undefined);
      const content = useRef<HTMLDivElement>(null);
      useLayoutEffect(() => {
        if (active) root.current?.focus();
      }, [active]);
      useLayoutEffect(() => {
        if (entry) {
          previous.current = entry.id;
          back.current?.focus();
        } else if (previous.current)
          content.current
            ?.querySelector<HTMLButtonElement>('[data-plugin-row="' + CSS.escape(previous.current) + '"]')
            ?.focus();
      }, [entry?.id]);
      const groups = [
        {
          id: 'builtinConfiguration' as const,
          items: snapshot.filter(
            (plugin) =>
              !plugin.external &&
              (views.some(({ key }) => key === plugin.id) ||
                settings.some(({ registrant }) => registrant === plugin.id)),
          ),
        },
        { id: 'localPlugins' as const, items: snapshot.filter((plugin) => plugin.external) },
      ];
      let editor;
      if (entry) {
        editor = views.some(({ key }) => key === entry.id)
          ? renderSlot('settings.plugin', {}, { entryKey: entry.id })
          : settings
              .filter(({ registrant }) => registrant === entry.id)
              .map(({ key }) => (
                <Fragment key={key}>
                  {renderFactorySlot('settings.section.view', { id: key, close })}
                </Fragment>
              ));
      }
      return (
        <section
          id="pluginCatalog"
          ref={root}
          className="catalog-page ui-content-width"
          tabIndex={-1}
          aria-label={t('pluginCatalog')}
        >
          <header className="catalog-header" hidden={Boolean(entry)}>
            <h1>{t('plugins')}</h1>
            <p className="hint">{t('introduction')}</p>
          </header>
          <p className="hint catalog-status" role="status">
            {outcomeText(status, t, formatError)}
          </p>
          <div className="catalog-content" ref={content}>
            {entry ? (
              <section className="catalog-detail">
                <Button ref={back} variant="quiet" className="catalog-back" onClick={close}>
                  <Icon name="chevron" />
                  {t('allPlugins')}
                </Button>
                <header className="catalog-detail-header">
                  <div className="plugin-symbol">
                    <Icon name={entry.icon ?? 'plugin'} />
                  </div>
                  <h1>{text(entry.title)}</h1>
                  <p className="hint">{text(entry.description)}</p>
                </header>
                <p className="hint">{failures.get(entry.id) ?? entry.error}</p>
                {editor}
              </section>
            ) : (
              groups.map((group) => (
                <section className="catalog-group" key={group.id}>
                  <h2>{t(group.id)}</h2>
                  {!group.items.length && <p className="hint">{t('empty')}</p>}
                  {group.items.map((plugin) => {
                    const description = failures.get(plugin.id) ?? plugin.error ?? text(plugin.description);
                    return (
                      <article className="catalog-row" key={plugin.id}>
                        <button
                          className="catalog-description ui-list-item"
                          type="button"
                          data-plugin-row={plugin.id}
                          aria-label={t('pluginSettings', { name: text(plugin.title) })}
                          disabled={Boolean(pending)}
                          onClick={() => {
                            setStatus(null);
                            setDetail(plugin.id);
                          }}
                        >
                          <span className="plugin-symbol">
                            <Icon name={plugin.icon ?? 'plugin'} />
                          </span>
                          <span>
                            <strong>{text(plugin.title)}</strong>
                            <small hidden={!description}>{description}</small>
                          </span>
                        </button>
                        {plugin.external && (
                          <Toggle
                            plugin={plugin}
                            title={text(plugin.title)}
                            signal={signal}
                            pending={pending}
                            setEnabled={setEnabled}
                            outcome={setStatus}
                          />
                        )}
                      </article>
                    );
                  })}
                </section>
              ))
            )}
          </div>
        </section>
      );
    },
    'plugins',
  );
  const ButtonView = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({
      hooks: { pages },
      open: () => pages.open('plugins'),
    }),
    function PluginsButton({ signal, usePages, open, t }) {
      const selected = usePages((value) => value);
      return (
        <Button
          variant="quiet"
          className="ui-nav-action"
          aria-label={t('browsePlugins')}
          aria-controls="pluginCatalog"
          aria-current={selected === 'plugins' ? 'page' : undefined}
          onClick={() => {
            if (!signal.aborted) open();
          }}
        >
          <Icon name="plugin" />
          <span className="ui-nav-label ui-truncate">{t('plugins')}</span>
        </Button>
      );
    },
    'plugins',
  );
  ctx.miniSlots.register('sidebar.actions', ButtonView, { id: 'plugins', order: -10 });
  ctx.miniSlots.register('main', Catalog, {
    key: 'plugins',
    children: { 'settings.plugin': { kind: 'keyed' } },
  });
  ctx.miniSlots.register('settings.section', Builtins, {
    id: 'built-in-plugins',
    label: { en: 'Built-in plugins', zh: '内置插件' },
    metadata: { icon: 'plugin' },
    order: 30,
  });
};

export default {
  inject: ['miniProjections', 'miniPages', 'miniBrowserProfile', 'miniSlots', 'locale'],
  apply: setup,
};
