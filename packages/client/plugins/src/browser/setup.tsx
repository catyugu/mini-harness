import './style.css';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { SlotOutlet, SlotProps, SlotViewProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { useLayoutEffect, useRef, useState } from 'react';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import type { Context } from 'mini-harness/cordis';
import type { PluginMetadata } from '@mini-harness/plugins/metadata';
import { pluginEndpoints } from '@mini-harness/plugins/endpoints';
import { patchSettings } from '@mini-harness/settings/endpoints';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import { Button, Icon, PanelHeader, usePopover } from '@mini-harness/ui-components';
import { en, zh } from './locale.ts';
import type { PluginBundle, PluginSubject } from './api.ts';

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
    <input
      type="checkbox"
      role="switch"
      className="toggle"
      name={plugin.id}
      aria-label={title}
      aria-busy={pending?.id === plugin.id || undefined}
      disabled={Boolean(pending)}
      data-plugin-toggle={plugin.id}
      checked={pending?.id === plugin.id ? pending.enabled : plugin.state !== 'disabled'}
      onChange={async ({ currentTarget }) => {
        if (signal.aborted) return;
        outcome(null);
        const message = await setEnabled(plugin.id, currentTarget.checked, signal);
        if (!signal.aborted) outcome(message);
      }}
    />
  );
}

const setup = async (ctx: Context) => {
  ctx.locale.register('plugins', { en, zh });
  const { miniSlots: slots, miniBrowserProfile: browserProfile } = ctx;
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
    (_owner: Observable<SlotViewProps<'root'>>) => ({ hooks: { plugins, controls }, setEnabled }),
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

  const Catalog = slots.bind(
    (_owner: Observable<SlotProps<'main'>>) => ({
      hooks: {
        plugins,
        controls,
        failures: browserProfile.failures,
        configuration: slots.outlet('plugins.row.config'),
        tabs: slots.outlet('plugins.tab'),
        items: slots.outlet('plugins.item'),
        addActions: slots.outlet('plugins.add.actions'),
      },
      outlets: {
        configuration: slots.outlet('plugins.row.config'),
        tabs: slots.outlet('plugins.tab'),
        items: slots.outlet('plugins.item'),
        add: slots.outlet('plugins.add.actions'),
        activation: slots.outlet('plugins.bundle.activation'),
        bundle: slots.outlet('plugins.bundle.config'),
        actions: slots.outlet('plugins.detail.actions'),
        badges: slots.outlet('plugins.detail.badge'),
        sections: slots.outlet('plugins.detail.section'),
      },
      setEnabled,
      refresh: () => plugins.refresh(),
    }),
    function Catalog({
      signal,
      usePlugins,
      useControls,
      useFailures,
      useConfiguration,
      useTabs,
      useItems,
      useAddActions,
      outlets,
      setEnabled,
      refresh,
      t,
      text,
      formatError,
    }) {
      const snapshot = usePlugins((value) => value);
      const pending = useControls((value) => value.pending);
      const failures = useFailures((value) => value);
      const configs = useConfiguration((value) => value);
      const tabs = useTabs((value) => value);
      const items = useItems((value) => value);
      const hasAddActions = useAddActions((value) => value.length > 0);
      const [detail, setDetail] = useState<{ kind: 'row' | 'bundle' | 'item'; id: string }>();
      const [tab, setTab] = useState<string>();
      const [page, setPage] = useState<string>();
      const [activation, setActivation] = useState<string>();
      const [status, setStatus] = useState<Outcome>(null);
      const back = useRef<HTMLButtonElement>(null);
      const previous = useRef<string>(undefined);
      const content = useRef<HTMLDivElement>(null);
      const bundles: PluginBundle[] = [];
      for (const plugin of snapshot.filter((plugin) => plugin.external)) {
        const id = plugin.module ?? plugin.id;
        const bundle = bundles.find((bundle) => bundle.id === id);
        if (bundle) bundle.entries = [...bundle.entries, plugin];
        else bundles.push({ id, entries: [plugin] });
      }
      const entry = snapshot.find((plugin) => detail?.kind === 'row' && plugin.id === detail.id);
      const bundle = bundles.find((bundle) => detail?.kind === 'bundle' && bundle.id === detail.id);
      const item = items.find((item) => detail?.kind === 'item' && item.identity === detail.id);
      let subject: PluginSubject | undefined;
      if (entry) subject = { kind: 'row', plugin: entry };
      else if (bundle) subject = { kind: 'bundle', bundle };
      else if (item) subject = { kind: 'item', id: item.identity };
      const activeTab = tabs.find((item) => item.identity === tab);
      const activating = bundles.find((bundle) => bundle.id === activation);
      useLayoutEffect(() => {
        if (detail) {
          previous.current = detail.id;
          back.current?.focus();
        } else if (previous.current)
          content.current
            ?.querySelector<HTMLButtonElement>('[data-plugin-row="' + CSS.escape(previous.current) + '"]')
            ?.focus();
      }, [detail]);
      const openPlugin = (id: string) => {
        setTab(undefined);
        setPage(undefined);
        setDetail({ kind: 'row', id });
      };
      function row(plugin: PluginMetadata) {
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
                openPlugin(plugin.id);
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
                setEnabled={async (id, enabled, lifetime) => {
                  const outcome = await setEnabled(id, enabled, lifetime);
                  if (enabled && !outcome && !lifetime.aborted) setActivation(plugin.module ?? plugin.id);
                  return outcome;
                }}
                outcome={setStatus}
              />
            )}
          </article>
        );
      }
      function detailBody() {
        if (entry)
          return (
            <>
              <PanelHeader
                title={
                  <>
                    {text(entry.title)}
                    <Slot outlet={outlets.badges} owner={{ subject: { kind: 'row', plugin: entry } }} />
                  </>
                }
                description={text(entry.description)}
                actions={
                  <Slot outlet={outlets.actions} owner={{ subject: { kind: 'row', plugin: entry } }} />
                }
              />
              <p className="hint">{failures.get(entry.id) ?? entry.error}</p>
              <Slot outlet={outlets.configuration} entryKey={entry.id} owner={{ view: 'page' }} />
            </>
          );
        if (bundle)
          return (
            <>
              <PanelHeader
                title={
                  <>
                    {bundle.id}
                    <Slot outlet={outlets.badges} owner={{ subject: { kind: 'bundle', bundle } }} />
                  </>
                }
                actions={<Slot outlet={outlets.actions} owner={{ subject: { kind: 'bundle', bundle } }} />}
              />
              <Slot outlet={outlets.bundle} entryKey={bundle.id} owner={{ view: 'page', bundle }} />
              {bundle.entries.map(row)}
            </>
          );
        if (item)
          return (
            <>
              <PanelHeader
                title={
                  <>
                    {text(item.metadata.title)}
                    <Slot outlet={outlets.badges} owner={{ subject: { kind: 'item', id: item.identity } }} />
                  </>
                }
                actions={
                  <Slot outlet={outlets.actions} owner={{ subject: { kind: 'item', id: item.identity } }} />
                }
              />
              <Slot outlet={outlets.items} only={item.identity} owner={{ view: 'page' }} />
            </>
          );
        return null;
      }
      return (
        <section
          id="pluginCatalog"
          className="catalog-page ui-content-width"
          tabIndex={-1}
          aria-label={t('pluginCatalog')}
        >
          {!subject && !page && (
            <PanelHeader
              title={t('plugins')}
              description={t('introduction')}
              actions={
                hasAddActions && <AddActions outlet={outlets.add} signal={signal} label={t('addPlugin')} />
              }
            />
          )}
          <p className="hint catalog-status" role="status">
            {outcomeText(status, t, formatError)}
          </p>
          {activating && (
            <Slot
              outlet={outlets.activation}
              entryKey={activating.id}
              owner={{
                bundle: activating,
                dismiss: () => setActivation(undefined),
                openDetails: () => {
                  setActivation(undefined);
                  setDetail({ kind: 'bundle', id: activating.id });
                },
              }}
            />
          )}
          <div className="catalog-content" ref={content}>
            {subject ? (
              <section className="catalog-detail">
                <Button
                  ref={back}
                  variant="quiet"
                  className="catalog-back"
                  onClick={() => setDetail(undefined)}
                >
                  <Icon name="chevron" />
                  {t('allPlugins')}
                </Button>
                {detailBody()}
                <Slot outlet={outlets.sections} owner={{ subject }} />
              </section>
            ) : (
              <>
                {!!tabs.length && !page && (
                  <div className="ui-actions" role="tablist" aria-label={t('plugins')}>
                    <Button role="tab" aria-selected={!activeTab} onClick={() => setTab(undefined)}>
                      {t('installed')}
                    </Button>
                    {tabs.map(({ identity, metadata }) => (
                      <Button
                        key={identity}
                        role="tab"
                        aria-selected={activeTab?.identity === identity}
                        onClick={() => setTab(identity)}
                      >
                        {text(metadata.title)}
                      </Button>
                    ))}
                  </div>
                )}
                {activeTab ? (
                  <>
                    {page && (
                      <Button variant="quiet" onClick={() => setPage(undefined)}>
                        <Icon name="chevron" />
                        {text(activeTab.metadata.title)}
                      </Button>
                    )}
                    <Slot
                      outlet={outlets.tabs}
                      only={activeTab.identity}
                      owner={{
                        page,
                        openPage: setPage,
                        closePage: () => setPage(undefined),
                        openPlugin,
                        refresh,
                      }}
                    />
                  </>
                ) : (
                  <>
                    <section className="catalog-group">
                      <h2>{t('builtinConfiguration')}</h2>
                      {snapshot
                        .filter((plugin) => !plugin.external && configs.some(({ key }) => key === plugin.id))
                        .map(row)}
                    </section>
                    <section className="catalog-group">
                      <h2>{t('localPlugins')}</h2>
                      {!bundles.length && <p className="hint">{t('empty')}</p>}
                      {bundles.map((bundle) => (
                        <div key={bundle.id}>
                          <Button
                            variant="quiet"
                            className="catalog-bundle"
                            onClick={() => setDetail({ kind: 'bundle', id: bundle.id })}
                          >
                            {bundle.id}
                          </Button>
                          {bundle.entries.map(row)}
                        </div>
                      ))}
                    </section>
                    {items.map(({ identity, metadata }) => (
                      <article key={identity} className="catalog-row">
                        <Button variant="quiet" onClick={() => setDetail({ kind: 'item', id: identity })}>
                          <strong>{text(metadata.title)}</strong>
                          {metadata.description && <small>{text(metadata.description)}</small>}
                          <Slot outlet={outlets.items} only={identity} owner={{ view: 'summary' }} />
                        </Button>
                      </article>
                    ))}
                  </>
                )}
              </>
            )}
          </div>
        </section>
      );
    },
    'plugins',
  );
  slots.register('main', Catalog, {
    key: 'plugins',
    children: {
      'plugins.add.actions': { kind: 'list', scope: 'root' },
      'plugins.tab': { kind: 'list', scope: 'root' },
      'plugins.item': { kind: 'list', scope: 'root' },
      'plugins.bundle.activation': { kind: 'keyed', scope: 'root' },
      'plugins.bundle.config': { kind: 'keyed', scope: 'root' },
      'plugins.row.config': { kind: 'keyed', scope: 'root' },
      'plugins.detail.actions': { kind: 'list', scope: 'root' },
      'plugins.detail.badge': { kind: 'list', scope: 'root' },
      'plugins.detail.section': { kind: 'list', scope: 'root' },
    },
  });
  slots.register(
    'sidebar.panellist',
    function PluginsIcon() {
      return <Icon name="plugin" />;
    },
    { id: 'plugins', order: -10, metadata: { title: { en: 'Plugins', zh: '插件' }, icon: 'plugin' } },
  );
  slots.register('settings.section', Builtins, {
    id: 'built-in-plugins',
    order: 30,
    metadata: { title: { en: 'Built-in plugins', zh: '内置插件' }, icon: 'plugin' },
  });
};
export default { inject: ['miniProjections', 'miniBrowserProfile', 'miniSlots', 'locale'], apply: setup };

const menuPlacement = {};
function AddActions({
  outlet,
  signal,
  label,
}: {
  outlet: SlotOutlet<SlotProps<'plugins.add.actions'>, undefined, 'plugins.add.actions'>;
  signal: AbortSignal;
  label: string;
}) {
  const add = usePopover(signal, menuPlacement);
  return (
    <>
      <Button ref={add.trigger} variant="quiet" aria-haspopup="menu" onClick={() => add.show()}>
        {label}
      </Button>
      <div ref={add.panel} className="ui-popover" popover="auto" role="menu">
        <Slot outlet={outlet} owner={{ dismiss: add.hide }} />
      </div>
    </>
  );
}
