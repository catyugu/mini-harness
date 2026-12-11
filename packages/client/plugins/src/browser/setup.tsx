import './style.css';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { SlotProps, SlotViewProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import { useLayoutEffect, useRef, useState } from 'react';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import type { Context } from 'mini-harness/cordis';
import type { PluginMetadata } from '@mini-harness/plugins/metadata';
import { pluginEndpoints } from '@mini-harness/plugins/endpoints';
import { patchSettings } from '@mini-harness/settings/endpoints';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import { Button, Icon, PanelHeader, Menu, ModalDialog } from '@mini-harness/ui-components';
import { en, zh } from './locale.ts';
import type { PluginBundle, PluginSubject } from './api.ts';
import { createOperations } from './operations.ts';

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
    'plugins',
  )(function Builtins({ signal, usePlugins, useControls, setEnabled, t, text, formatError }) {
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
  });

  const Catalog = slots.bind((_owner: Observable<SlotProps<'main'>>, signal) => {
    const refresh = async () => {
      await browserProfile.refresh();
      await plugins.refresh();
    };
    const operations = createOperations(ctx, signal, plugins.getSnapshot, refresh);
    return {
      hooks: {
        plugins,
        controls,
        failures: browserProfile.failures,
        configuration: slots.outlet('plugins.row.config'),
        sections: slots.outlet('settings.section'),
        tabs: slots.outlet('plugins.tab'),
        items: slots.outlet('plugins.item'),
        addActions: slots.outlet('plugins.add.actions'),
        navigation: ctx.miniPages,
        operation: operations,
        availability: operations.availability,
      },
      Section: slots.factory('settings.section.view'),
      setEnabled,
      refresh,
      install: operations.install,
      update: operations.update,
      confirmOperation: operations.confirm,
      closeOperation: operations.close,
    };
  }, 'plugins')(function Catalog({
    signal,
    usePlugins,
    useControls,
    useFailures,
    useConfiguration,
    useSections,
    useNavigation,
    useOperation,
    useAvailability,
    Section,
    install,
    update,
    confirmOperation,
    closeOperation,
    useTabs,
    useItems,
    useAddActions,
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
    const sections = useSections((value) => value);
    const operation = useOperation((value) => value);
    const availability = useAvailability((value) => value);
    const navigation = useNavigation((value) => value);
    const tabs = useTabs((value) => value);
    const items = useItems((value) => value);
    const hasAddActions = useAddActions((value) => value.length > 0);
    const [detail, setDetail] = useState<{
      kind: 'row' | 'bundle' | 'item';
      id: string;
      parent?: { kind: 'bundle'; id: string };
    }>();
    const [tab, setTab] = useState<number>();
    const [page, setPage] = useState<string>();
    const [activation, setActivation] = useState<string>();
    const [status, setStatus] = useState<Outcome>(null);
    const back = useRef<HTMLButtonElement>(null);
    const previous = useRef<string>(undefined);
    const content = useRef<HTMLDivElement>(null);
    const bundles: PluginBundle[] = [];
    for (const plugin of snapshot.filter((plugin) => plugin.external)) {
      const id = plugin.packageName ?? plugin.id;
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
    const activeTab = tabs.find((item) => item.id === tab);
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
    useLayoutEffect(() => {
      if (tab !== undefined && !tabs.some((entry) => entry.id === tab)) {
        setTab(undefined);
        setPage(undefined);
      }
      if (navigation !== 'plugins') setPage(undefined);
      if (detail && !subject) setDetail(undefined);
    }, [tabs, tab, navigation, detail, subject]);
    function closeDetail() {
      setDetail(detail?.parent);
    }
    function openDetail(kind: 'row' | 'bundle', id: string) {
      setPage(undefined);
      setDetail({
        kind,
        id,
        ...(bundle && kind === 'row' ? { parent: { kind: 'bundle' as const, id: bundle.id } } : {}),
      });
    }
    const sectionsFor = (entries: readonly PluginMetadata[]) =>
      sections.filter((section) => entries.some((entry) => entry.id === section.ownerId));
    let detailTitle: string | undefined;
    if (entry) detailTitle = text(entry.title);
    else if (bundle) detailTitle = bundle.id;
    else if (item) detailTitle = text(item.metadata.title);
    let operationTitle: string | undefined;
    if (operation?.kind === 'install') operationTitle = text(operation.target.title);
    else if (operation?.kind === 'update') operationTitle = operation.target.packageName;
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
              openDetail('row', plugin.id);
            }}
          >
            <span className="plugin-symbol">
              <Icon name={plugin.icon ?? 'plugin'} />
            </span>
            <span>
              <strong>{text(plugin.title)}</strong>
              <small>
                {description || (
                  <Slot name="plugins.row.config" entryKey={plugin.id} owner={{ view: 'summary' }} />
                )}
              </small>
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
                if (enabled && !outcome && !lifetime.aborted) setActivation(plugin.packageName ?? plugin.id);
                return outcome;
              }}
              outcome={setStatus}
            />
          )}
        </article>
      );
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
            actions={hasAddActions && <AddActions signal={signal} label={t('addPlugin')} />}
          />
        )}
        <p className="hint catalog-status" role="status">
          {outcomeText(status, t, formatError)}
        </p>
        {activating && (
          <Slot
            name="plugins.bundle.activation"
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
        {operation && (
          <ModalDialog title={t(operation.kind)} closeLabel={t('close')} close={closeOperation}>
            <h3>
              {operationTitle} {operation.target.version}
            </h3>
            <p className="hint">
              <code>{operation.target.spec}</code>
            </p>
            {operation.phase === 'confirm' && (
              <>
                <p>{t('confirmOperation')}</p>
                <div className="ui-actions">
                  <Button variant="quiet" onClick={closeOperation}>
                    {t('cancel')}
                  </Button>
                  <Button variant="primary" onClick={() => void confirmOperation()}>
                    {t(operation.kind)}
                  </Button>
                </div>
              </>
            )}
            {operation.phase === 'running' && <progress aria-label={t('operationRunning')} />}
            <ol className="plugin-progress" aria-live="polite">
              {operation.steps.map((step, index) => (
                <li key={index}>{text(step.message)}</li>
              ))}
            </ol>
            {operation.phase === 'done' && <p role="status">{t('operationDone')}</p>}
            {operation.error !== undefined && (
              <p role="alert" className="form-error">
                {formatError(operation.error)}
              </p>
            )}
          </ModalDialog>
        )}
        <div className="catalog-content" ref={content}>
          {subject && (
            <section className="catalog-detail">
              <Button ref={back} variant="quiet" className="catalog-back" onClick={closeDetail}>
                <Icon name="chevron" />
                {t('allPlugins')}
              </Button>
              <PanelHeader
                title={
                  <>
                    {detailTitle}
                    <Slot name="plugins.detail.badge" owner={{ subject }} />
                  </>
                }
                description={
                  entry
                    ? text(entry.description)
                    : item?.metadata.description && text(item.metadata.description)
                }
                actions={<Slot name="plugins.detail.actions" owner={{ subject }} />}
              />
              {entry && (
                <>
                  <p className="hint">{failures.get(entry.id) ?? entry.error}</p>
                  <Slot
                    name="plugins.row.config"
                    entryKey={entry.id}
                    owner={{ view: 'page' }}
                    fallback={sectionsFor([entry]).map(({ identity }) => (
                      <Section key={identity} id={identity} close={closeDetail} />
                    ))}
                  />
                </>
              )}
              {bundle && (
                <>
                  <Slot
                    name="plugins.bundle.config"
                    entryKey={bundle.id}
                    owner={{ view: 'page', bundle }}
                    fallback={sectionsFor(bundle.entries).map(({ identity }) => (
                      <Section key={identity} id={identity} close={closeDetail} />
                    ))}
                  />
                  {bundle.entries.map(row)}
                </>
              )}
              {item && <Slot name="plugins.item" only={item.identity} owner={{ view: 'page' }} />}
              <Slot name="plugins.detail.section" owner={{ subject }} />
            </section>
          )}
          {!subject && (
            <>
              {!!tabs.length && !page && (
                <div className="ui-actions" role="tablist" aria-label={t('plugins')}>
                  <Button
                    role="tab"
                    aria-selected={!activeTab}
                    onClick={() => {
                      setTab(undefined);
                      setPage(undefined);
                    }}
                  >
                    {t('installed')}
                  </Button>
                  {tabs.map(({ id, identity, metadata }) => (
                    <Button
                      key={identity}
                      role="tab"
                      aria-selected={activeTab?.identity === identity}
                      onClick={() => {
                        setTab(id);
                        setPage(undefined);
                      }}
                    >
                      {text(metadata.title)}
                    </Button>
                  ))}
                </div>
              )}
              {activeTab && (
                <>
                  {page && (
                    <Button variant="quiet" onClick={() => setPage(undefined)}>
                      <Icon name="chevron" />
                      {text(activeTab.metadata.title)}
                    </Button>
                  )}
                  <Slot
                    name="plugins.tab"
                    only={activeTab.identity}
                    owner={{
                      page,
                      openPage: setPage,
                      closePage: () => setPage(undefined),
                      openPlugin: (id) => openDetail('row', id),
                      openPackage: (id) => {
                        if (bundles.some((bundle) => bundle.id === id)) openDetail('bundle', id);
                      },
                      refresh,
                      busy: operation?.phase === 'running',
                      ...(availability & 1 ? { install } : {}),
                      ...(availability & 2 ? { update } : {}),
                    }}
                  />
                </>
              )}
              {!activeTab && (
                <>
                  <section className="catalog-group">
                    <h2>{t('builtinConfiguration')}</h2>
                    {snapshot
                      .filter(
                        (plugin) =>
                          !plugin.external &&
                          (configs.some(({ key }) => key === plugin.id) || sectionsFor([plugin]).length > 0),
                      )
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
                        <Slot name="plugins.item" only={identity} owner={{ view: 'summary' }} />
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
  });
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
    {
      id: 'plugins',
      order: -10,
      metadata: {
        title: { en: en.plugins, zh: zh.plugins },
        label: { en: en.browsePlugins, zh: zh.browsePlugins },
        icon: 'plugin',
      },
    },
  );
  slots.register('settings.section', Builtins, {
    id: 'built-in-plugins',
    order: 30,
    metadata: { title: { en: 'Built-in plugins', zh: '内置插件' }, icon: 'plugin' },
  });
};
export default {
  inject: ['miniProjections', 'miniBrowserProfile', 'miniSlots', 'miniPages', 'locale'],
  apply: setup,
};

function AddActions({ signal, label }: { signal: AbortSignal; label: string }) {
  return (
    <Menu
      signal={signal}
      label={label}
      trigger={(props) => (
        <Button {...props} variant="quiet">
          {label}
        </Button>
      )}
    >
      {({ signal, close }) => <Slot name="plugins.add.actions" signal={signal} owner={{ dismiss: close }} />}
    </Menu>
  );
}
