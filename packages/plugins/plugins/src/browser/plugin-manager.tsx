import css from './style.module.css';
import type { TranslateNS } from '@mini-harness/ui-slots';
import { useLayoutEffect, useRef, useState } from 'react';
import { remoteCall } from '@mini-harness/transport/client';
import type { Context } from '@mini-harness/cordis';
import type { PluginMetadata } from '../index.ts';
import { patchSettings } from '@mini-harness/settings';
import { RemoteStore } from '@mini-harness/ui-runtime';
import { createNotifier } from '@mini-harness/ui-runtime';
import { Button, Icon, Menu, StateDot, Switch } from '@mini-harness/ui-primitives';
import { en, zh } from './locale.ts';

type PendingToggle = { id: string; enabled: boolean };
type Outcome = { kind: 'savedServer' | 'failedToStart' | 'error'; error: unknown } | null;
function outcomeText(value: Outcome, t: TranslateNS<'plugins'>, formatError: (error: unknown) => string) {
  if (!value) return '';
  const error = formatError(value.error);
  if (value.kind === 'error') return error;
  return t(value.kind, { error });
}

function PluginArtwork({ src }: { src: string | undefined }) {
  const [failed, setFailed] = useState<string>();
  return (
    <span className={css['plugin-symbol']!}>
      {src && src !== failed ? (
        <img src={src} alt="" onError={() => setFailed(src)} />
      ) : (
        <Icon name="plugin" />
      )}
    </span>
  );
}

function PluginDiagnostic({
  plugin,
  browserError,
  title,
  switchVisible,
  t,
}: {
  plugin: PluginMetadata;
  browserError: string | undefined;
  title: string;
  switchVisible: boolean;
  t: TranslateNS<'plugins'>;
}) {
  const [open, setOpen] = useState(false);
  const error = [plugin.error, browserError].filter(Boolean).join('\n\n');
  const failed = browserError !== undefined || plugin.state === 'failed';
  const state = failed ? 'failed' : error ? 'warning' : plugin.state;
  if (open && !error) setOpen(false);
  if (state === 'ready' || state === 'declared' || (state === 'disabled' && switchVisible)) return null;
  const label = t(state);
  const indicator = (
    <>
      {(failed || error) && <StateDot state={failed ? 'error' : 'warning'} />}
      {label}
    </>
  );
  if (!error)
    return (
      <span className={css['diagnostic']!} data-danger={failed || undefined}>
        {indicator}
      </span>
    );
  const name = title + ': ' + label;
  return (
    <Menu
      open={open}
      onClose={() => setOpen(false)}
      align="end"
      role="presentation"
      label={name}
      className={css['diagnostic']!}
      listClassName={css['diagnostic-panel']!}
      anchor={
        <Button
          size="sm"
          data-danger={failed || undefined}
          aria-label={name}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {indicator}
        </Button>
      }
    >
      <div role="region" aria-label={name} tabIndex={0}>
        {error}
      </div>
    </Menu>
  );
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
  pending: PendingToggle | undefined;
  setEnabled(id: string, enabled: boolean, signal: AbortSignal): Promise<Outcome>;
  outcome(message: Outcome): void;
}) {
  return (
    <Switch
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

export const setup = async (ctx: Context) => {
  ctx.locale.register('plugins', { en, zh });
  const { miniPages: pages, miniBrowserProfile: browserProfile } = ctx;
  const plugins = new RemoteStore(ctx.fiber.signal, () => ctx['remote.plugins'].list({}));
  await plugins.refresh();
  ctx.miniProjections.register('plugins', plugins);
  const notifications = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  let pending: PendingToggle | undefined;
  const controls = {
    getSnapshot: () => pending,
    subscribe: notifications.subscribe,
  };
  function publish(next?: PendingToggle) {
    pending = next;
    notifications.notify();
  }
  async function setEnabled(id: string, enabled: boolean, signal: AbortSignal): Promise<Outcome> {
    if (pending) return null;
    publish({ id, enabled });
    try {
      // Runtime IDs include group ancestors; Profile patches address globally unique source IDs.
      const sourceId = id.split('/').at(-1)!;
      await remoteCall(ctx, patchSettings, { patches: [{ id: sourceId, disabled: !enabled }] }, signal);
      try {
        await Promise.all([browserProfile.refresh(), plugins.refresh()]);
        const failed = browserProfile.failures.getSnapshot();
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
      const error = plugins.getSnapshot().find((plugin) => plugin.id === id)?.error;
      return enabled && error ? { kind: 'failedToStart', error } : null;
    } catch (error) {
      return { kind: 'error', error };
    } finally {
      publish();
    }
  }

  const configuration = ctx.miniSlots.outlet('settings.plugin');

  ctx.miniSlots.inject('sidebar.actions', () =>
    ctx.miniSlots.register(
      {
        name: 'sidebar.actions',
        id: 'plugins',
        order: -10,
        inject: () => ({
          hooks: { pages },
          open: () => pages.open('plugins'),
        }),
        locale: 'plugins',
      },
      function PluginsButton({ signal, usePages, open, t }) {
        const selected = usePages((value) => value);
        return (
          <Button
            variant="ghost"
            className={css['catalog-launcher']!}
            aria-label={t('browsePlugins')}
            aria-controls="pluginCatalog"
            aria-current={selected === 'plugins' ? 'page' : undefined}
            onClick={() => {
              if (!signal.aborted) open();
            }}
          >
            <Icon name="plugin" />
            <span>{t('plugins')}</span>
          </Button>
        );
      },
    ),
  );
  ctx.miniSlots.inject('main', () =>
    ctx.miniSlots.register(
      {
        name: 'main',
        key: 'plugins',
        children: { 'settings.plugin': { kind: 'keyed', scope: 'root' } },
        inject: () => ({
          hooks: { plugins, controls, configuration, failures: browserProfile.failures },
          setEnabled,
        }),
        locale: 'plugins',
      },
      function Catalog({
        signal,
        usePlugins,
        useControls,
        useConfiguration,
        useFailures,
        setEnabled,
        renderSlot,
        t,
        text,
        formatError,
      }) {
        const snapshot = usePlugins((value) => value);
        const pending = useControls((value) => value);
        const failures = useFailures((value) => value);
        const views = useConfiguration((value) => value);
        const [detail, setDetail] = useState<string>();
        const [status, setStatus] = useState<Outcome>(null);
        const groups = [
          {
            id: 'builtinPlugins' as const,
            items: snapshot.filter(
              (plugin) => !plugin.external && views.some(({ key }) => key === plugin.id),
            ),
          },
          { id: 'localPlugins' as const, items: snapshot.filter((plugin) => plugin.external) },
        ];
        // A settings view can briefly unregister while its plugin reloads.
        const entry = snapshot.find(({ id }) => id === detail);
        if (detail !== undefined && !entry) setDetail(undefined);
        const entryError = entry && (failures.get(entry.id) ?? entry.error);
        const root = useRef<HTMLElement>(null);
        const back = useRef<HTMLButtonElement>(null);
        const previous = useRef<string>(undefined);
        useLayoutEffect(() => {
          if (entry) back.current?.focus();
          else {
            const row = previous.current
              ? root.current?.querySelector<HTMLButtonElement>(
                  '[data-plugin-row="' + CSS.escape(previous.current) + '"]',
                )
              : undefined;
            (row && !row.disabled ? row : root.current)?.focus();
          }
          previous.current = entry?.id;
        }, [entry?.id]);
        return (
          <section
            id="pluginCatalog"
            ref={root}
            className={css['catalog-page']!}
            tabIndex={-1}
            aria-label={t('pluginCatalog')}
          >
            {!entry && (
              <header className={css['catalog-header']!}>
                <h1>{t('plugins')}</h1>
                <p>{t('introduction')}</p>
              </header>
            )}
            <p data-plugin-status className={css['catalog-status']!} role="status">
              {outcomeText(status, t, formatError)}
            </p>
            {entry ? (
              <section>
                <Button
                  ref={back}
                  variant="ghost"
                  className={css['catalog-back']!}
                  onClick={() => setDetail(undefined)}
                >
                  <Icon name="chevron" />
                  {t('allPlugins')}
                </Button>
                <header className={css['catalog-detail-header']!}>
                  <PluginArtwork src={entry.icon} />
                  <h1>{text(entry.title)}</h1>
                  <p>{text(entry.description)}</p>
                </header>
                {entryError && (
                  <aside className={css['detail-diagnostic']!} aria-label={t('diagnostics')}>
                    <strong>{t('diagnostics')}</strong>
                    <PluginDiagnostic
                      plugin={entry}
                      browserError={failures.get(entry.id)}
                      title={text(entry.title)}
                      switchVisible={false}
                      t={t}
                    />
                  </aside>
                )}
                {views.some(({ key }) => key === entry.id) &&
                  renderSlot('settings.plugin', {}, { entryKey: entry.id })}
              </section>
            ) : (
              groups.map((group) => (
                <section className={css['catalog-group']!} key={group.id}>
                  <h2>{t(group.id)}</h2>
                  {!group.items.length && <p className={css['catalog-empty']!}>{t('empty')}</p>}
                  {group.items.map((plugin) => {
                    const title = text(plugin.title);
                    const description = text(plugin.description);
                    const switchVisible = plugin.external && plugin.toggle;
                    return (
                      <article className={css['catalog-row']!} key={plugin.id}>
                        <button
                          className={css['catalog-description']!}
                          type="button"
                          data-plugin-row={plugin.id}
                          aria-label={t('pluginSettings', { name: title })}
                          disabled={Boolean(pending)}
                          onClick={() => {
                            setStatus(null);
                            setDetail(plugin.id);
                          }}
                        >
                          <PluginArtwork src={plugin.icon} />
                          <span className={css['plugin-copy']!}>
                            <strong>{title}</strong>
                            {description && <small>{description}</small>}
                          </span>
                        </button>
                        <PluginDiagnostic
                          plugin={plugin}
                          browserError={failures.get(plugin.id)}
                          title={title}
                          switchVisible={switchVisible}
                          t={t}
                        />
                        {switchVisible && (
                          <Toggle
                            plugin={plugin}
                            title={title}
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
          </section>
        );
      },
    ),
  );
  ctx.miniSlots.inject('settings.section', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.section',
        id: 'built-in-plugins',
        label: { en: 'Built-in plugins', zh: '内置插件' },
        metadata: { icon: 'plugin' },
        order: 30,
        inject: () => ({ hooks: { plugins, controls, failures: browserProfile.failures }, setEnabled }),
        locale: 'plugins',
      },
      function Builtins({ signal, usePlugins, useControls, useFailures, setEnabled, t, text, formatError }) {
        const builtin = usePlugins((value) => value).filter((plugin) => !plugin.external);
        const pending = useControls((value) => value);
        const failures = useFailures((value) => value);
        const [status, setStatus] = useState<Outcome>(null);
        const other = builtin.filter((plugin) => !plugin.toggle);
        const renderPlugin = (plugin: PluginMetadata) => {
          const title = text(plugin.title);
          const description = text(plugin.description);
          return (
            <div
              className={css[plugin.toggle ? 'builtin-row' : 'builtin-card']!}
              data-plugin-inventory={plugin.id}
              key={plugin.id}
            >
              <div className={css['plugin-copy']!}>
                <strong>{title}</strong>
                {description && <small>{description}</small>}
              </div>
              <PluginDiagnostic
                plugin={plugin}
                browserError={failures.get(plugin.id)}
                title={title}
                switchVisible={plugin.toggle}
                t={t}
              />
              {plugin.toggle && (
                <Toggle
                  plugin={plugin}
                  title={title}
                  signal={signal}
                  pending={pending}
                  setEnabled={setEnabled}
                  outcome={setStatus}
                />
              )}
            </div>
          );
        };
        return (
          <div>
            <p data-plugin-status className={css['catalog-status']!} role="status">
              {outcomeText(status, t, formatError)}
            </p>
            {!builtin.length && <p className={css['catalog-empty']!}>{t('empty')}</p>}
            {builtin.filter((plugin) => plugin.toggle).map(renderPlugin)}
            {other.length > 0 && (
              <section className={css['builtin-inventory']!}>
                <h4>{t('otherBuiltins')}</h4>
                <p>{t('builtinGuidance')}</p>
                <div className={css['builtin-grid']!}>{other.map(renderPlugin)}</div>
              </section>
            )}
          </div>
        );
      },
    ),
  );
};
