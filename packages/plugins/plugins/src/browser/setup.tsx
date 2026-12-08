import { ViewBoundary } from '@mini-harness/ui-slots/browser/slot';
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';
import { browserPluginId } from '@mini-harness/ui-runtime/plugin-settings';
import type { Context } from 'mini-harness/cordis';
import type { BrowserProfile } from '@mini-harness/ui-runtime/bootstrap';
import type { PluginMetadata } from '../shared/metadata.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { Button, Icon } from '@mini-harness/ui-components';

const optional = (item: PluginMetadata) => !item.id.startsWith('core:');

const setup = async (ctx: Context) => {
  const { miniPages: pages, miniSettingsRegistry: registry, miniBrowserProfile: browserProfile } = ctx;
  const plugins = new RemoteStore(() => browserRequest<PluginMetadata[]>(ctx, '/plugins'));
  await plugins.refresh();
  ctx.miniProjections.register('plugins', plugins);

  const updates = new EventTarget();
  let pending: { id: string; enabled: boolean } | undefined;
  let detail: string | undefined;
  function publish() {
    updates.dispatchEvent(new Event('change'));
  }
  const subscribe = (notify: () => void) => {
    updates.addEventListener('change', notify);
    return () => updates.removeEventListener('change', notify);
  };
  const getPending = () => pending;
  const getDetail = () => detail;
  const setDetail = (id?: string) => {
    detail = id;
    publish();
  };
  const subscribeFailures = (notify: () => void) => ctx.on('browser/plugin-failures', notify);
  const subscribeViews = (notify: () => void) => ctx.on('settings/plugin-renderers-changed', notify);
  const readFailures = () => browserProfile.failures();
  const readViews = () => registry.pluginViews();

  async function setEnabled(id: string, enabled: boolean) {
    if (pending) return '';
    pending = { id, enabled };
    publish();
    try {
      const profile = await browserRequest<BrowserProfile>(
        ctx,
        '/settings',
        payload('PATCH', { plugins: [{ id, disabled: !enabled }] }),
      );
      try {
        const [failures] = await Promise.all([browserProfile.apply(profile), plugins.refresh()]);
        if (failures.size)
          return 'Saved on the server. Browser plugins failed: ' + [...failures.keys()].join(', ');
      } catch (error) {
        return 'Saved on the server. ' + (error instanceof Error ? error.message : String(error));
      }
      const failure = browserProfile.failure(id) ?? plugins.get().find((plugin) => plugin.id === id)?.error;
      return enabled && failure ? 'Configuration saved. Plugin failed to start: ' + failure : '';
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    } finally {
      pending = undefined;
      publish();
    }
  }

  function Toggle({
    plugin,
    signal,
    outcome,
  }: {
    plugin: PluginMetadata;
    signal: AbortSignal;
    outcome(text: string): void;
  }) {
    const pending = useSyncExternalStore(subscribe, getPending);
    return (
      <input
        type="checkbox"
        role="switch"
        className="toggle"
        name={plugin.title}
        aria-label={plugin.title}
        aria-busy={pending?.id === plugin.id || undefined}
        disabled={Boolean(pending)}
        data-plugin-toggle={plugin.id}
        checked={pending?.id === plugin.id ? pending.enabled : plugin.state !== 'disabled'}
        onChange={async ({ currentTarget }) => {
          if (signal.aborted) return;
          outcome('');
          const text = await setEnabled(plugin.id, currentTarget.checked);
          if (!signal.aborted) outcome(text);
        }}
      />
    );
  }

  function Builtins({ signal }: { signal: AbortSignal }) {
    const snapshot = useSyncExternalStore(plugins.subscribe, plugins.get);
    const [status, setStatus] = useState('');
    const builtin = snapshot.filter((plugin) => !plugin.external);
    return (
      <div className="builtin-plugins">
        <p className="hint catalog-status" role="status">
          {status}
        </p>
        <div className="builtin-list">
          {[
            { title: 'Optional plugins', items: builtin.filter(optional), optional: true },
            { title: 'Core plugins', items: builtin.filter((plugin) => !optional(plugin)), optional: false },
          ].map((group) => (
            <div className="builtin-group" key={group.title}>
              <h4>{group.title}</h4>
              {group.items.map((plugin) => (
                <div className="builtin-row" key={plugin.id}>
                  <div>
                    <strong>{plugin.title}</strong>
                    <small>{plugin.description}</small>
                  </div>
                  {group.optional && <Toggle plugin={plugin} signal={signal} outcome={setStatus} />}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    );
  }

  function Configuration({
    contribution,
    signal,
  }: {
    contribution: ReturnType<typeof readViews> extends ReadonlyMap<string, infer V> ? V : never;
    signal: AbortSignal;
  }) {
    const lifetime = useMemo(() => AbortSignal.any([signal, contribution.signal]), [contribution, signal]);
    return (
      <div>
        <ViewBoundary key={contribution.id}>
          <contribution.View signal={lifetime} />
        </ViewBoundary>
      </div>
    );
  }

  function Catalog({ signal }: { signal: AbortSignal }) {
    const snapshot = useSyncExternalStore(plugins.subscribe, plugins.get);
    const pending = useSyncExternalStore(subscribe, getPending);
    const detail = useSyncExternalStore(subscribe, getDetail);
    const failures = useSyncExternalStore(subscribeFailures, readFailures);
    const views = useSyncExternalStore(subscribeViews, readViews);
    const [status, setStatus] = useState('');
    const entry = snapshot.find(({ id }) => id === detail);
    const contribution = entry && views.get(entry.id);
    const back = useRef<HTMLButtonElement>(null);
    const previous = useRef<string>(undefined);
    const content = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
      if (entry) {
        previous.current = entry.id;
        back.current?.focus();
      } else if (previous.current) {
        content.current
          ?.querySelector<HTMLButtonElement>('[data-plugin-row="' + CSS.escape(previous.current) + '"]')
          ?.focus();
      }
    }, [entry?.id]);
    const groups = [
      {
        title: 'Built-in configuration',
        items: snapshot.filter((plugin) => !plugin.external && views.has(plugin.id)),
      },
      { title: 'Local plugins', items: snapshot.filter((plugin) => plugin.external) },
    ];
    return (
      <section
        id="pluginCatalog"
        className="catalog-page ui-content-width"
        tabIndex={-1}
        aria-label="Plugin catalog"
      >
        <header className="catalog-header" hidden={Boolean(entry)}>
          <h1>Plugins</h1>
          <p className="hint">Configure built-in capabilities and manage local plugins.</p>
        </header>
        <p className="hint catalog-status" role="status">
          {status}
        </p>
        <div className="catalog-content" ref={content}>
          {entry ? (
            <section className="catalog-detail">
              <Button
                ref={back}
                variant="quiet"
                className="catalog-back"
                onClick={() => setDetail(undefined)}
              >
                <Icon name="chevron" />
                All plugins
              </Button>
              <header className="catalog-detail-header">
                <div className="plugin-symbol">
                  <Icon name={entry.icon ?? 'plugin'} />
                </div>
                <h1>{entry.title}</h1>
                <p className="hint" hidden={!entry.description}>
                  {entry.description}
                </p>
              </header>
              <p className="hint">{failures.get(entry.id) ?? entry.error}</p>
              {contribution && (
                <Configuration key={contribution.id} contribution={contribution} signal={signal} />
              )}
            </section>
          ) : (
            groups.map((group) => (
              <section className="catalog-group" key={group.title}>
                <h2>{group.title}</h2>
                {!group.items.length && <p className="hint">No plugins available.</p>}
                {group.items.map((plugin) => {
                  const description = failures.get(plugin.id) ?? plugin.error ?? plugin.description;
                  return (
                    <article className="catalog-row" key={plugin.id}>
                      <button
                        className="catalog-description ui-list-item"
                        type="button"
                        data-plugin-row={plugin.id}
                        aria-label={plugin.title + ' settings'}
                        disabled={Boolean(pending)}
                        onClick={() => {
                          setStatus('');
                          setDetail(plugin.id);
                        }}
                      >
                        <span className="plugin-symbol">
                          <Icon name={plugin.icon ?? 'plugin'} />
                        </span>
                        <span>
                          <strong>{plugin.title}</strong>
                          <small hidden={!description}>{description}</small>
                        </span>
                      </button>
                      {plugin.external && <Toggle plugin={plugin} signal={signal} outcome={setStatus} />}
                    </article>
                  );
                })}
              </section>
            ))
          )}
        </div>
      </section>
    );
  }

  ctx.miniSlots.register(
    'sidebar.actions',
    function PluginsButton({ signal }) {
      const selected = useSyncExternalStore(pages.subscribe, pages.getActive);
      return (
        <Button
          variant="quiet"
          className="ui-nav-action"
          aria-label="Browse plugins"
          aria-controls="pluginCatalog"
          aria-current={selected === 'plugins' ? 'page' : undefined}
          onClick={() => {
            if (signal.aborted) return;
            setDetail();
            pages.open('plugins');
          }}
        >
          <Icon name="plugin" />
          <span className="ui-nav-label ui-truncate">Plugins</span>
        </Button>
      );
    },
    { key: 'plugins', order: -10 },
  );
  pages.register('plugins', Catalog);
  registry.registerSection({ id: 'built-in-plugins', title: 'Built-in plugins', icon: 'plugin', order: 30 });
  registry.register(browserPluginId(ctx), {
    id: 'built-in-plugins',
    sectionId: 'built-in-plugins',
    View: Builtins,
  });
};

export default {
  inject: ['miniProjections', 'miniSettingsRegistry', 'miniPages', 'miniBrowserProfile', 'miniSlots'],
  provide: [],
  apply: setup,
};
