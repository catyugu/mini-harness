import css from './style.module.css';
import type { TranslateNS } from '@mini-harness/ui-slots';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { remoteCall } from '@mini-harness/transport/client';
import type { Context } from '@mini-harness/cordis';
import type { PluginMetadata } from '../shared.ts';
import { patchSettings } from '@mini-harness/settings/shared';
import { createNotifier, RemoteStore } from '@mini-harness/ui-runtime';
import { MetaText, Button, Icon, Menu, StateDot, Switch } from '@mini-harness/ui-primitives';
import { en, zh } from './locale.ts';

type Outcome = { kind: 'savedServer' | 'failedToStart' | 'error'; error: unknown } | null;
function outcomeText(value: Outcome, t: TranslateNS<'plugins'>, formatError: (error: unknown) => string) {
  if (!value) return '';
  const error = formatError(value.error);
  return value.kind === 'error' ? error : t(value.kind, { error });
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

function PluginCopy({ title, description }: { title: string; description: string }) {
  return (
    <span className={css['plugin-copy']!}>
      <strong>{title}</strong>
      {description && <small>{description}</small>}
    </span>
  );
}

function PluginControls({
  plugin,
  toggle,
  title,
  failures,
  t,
  signal,
  pending,
  setEnabled,
  outcome,
}: {
  plugin: PluginMetadata;
  toggle: boolean;
  title: string;
  failures: ReadonlyMap<string, string>;
  t: TranslateNS<'plugins'>;
  signal: AbortSignal;
  pending: string | undefined;
  setEnabled(id: string, enabled: boolean): Promise<Outcome>;
  outcome(message: Outcome): void;
}) {
  return (
    <>
      <PluginDiagnostic
        plugin={plugin}
        browserError={failures.get(plugin.id)}
        title={title}
        switchVisible={toggle}
        t={t}
      />
      {toggle && (
        <Switch
          label={title}
          aria-busy={pending === plugin.id || undefined}
          disabled={Boolean(pending)}
          data-plugin-toggle={plugin.id}
          checked={plugin.state !== 'disabled'}
          onChange={async (checked) => {
            if (signal.aborted) return;
            outcome(null);
            const message = await setEnabled(plugin.id, checked);
            if (!signal.aborted) outcome(message);
          }}
        />
      )}
    </>
  );
}

export const setup = async (ctx: Context) => {
  ctx.locale.register('plugins', { en, zh });
  const { miniPages: pages, miniBrowserProfile: browserProfile } = ctx;
  const plugins = new RemoteStore(ctx.fiber.signal, () => ctx['remote.plugins'].list({}));
  await plugins.refresh();
  ctx.miniProjections.register('plugins', plugins);
  const notifications = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  let pending: string | undefined;
  const controls = {
    getSnapshot: () => pending,
    subscribe: notifications.subscribe,
  };
  function publish(next?: string) {
    pending = next;
    notifications.notify();
  }
  async function setEnabled(id: string, enabled: boolean): Promise<Outcome> {
    if (pending) return null;
    publish(id);
    try {
      // Runtime IDs include group ancestors; Profile patches address globally unique source IDs.
      const sourceId = id.split('/').at(-1)!;
      await remoteCall(ctx, patchSettings, { patches: [{ id: sourceId, disabled: !enabled }] });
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
        const contributions = useConfiguration((value) => value);
        const configured = useMemo(() => new Set(contributions.map((view) => view.key)), [contributions]);
        const [detail, setDetail] = useState<string>();
        const [status, setStatus] = useState<Outcome>(null);
        const controls = { failures, signal, pending, setEnabled, outcome: setStatus, t };
        const entry =
          detail === undefined
            ? undefined
            : snapshot.find(
                (plugin) => plugin.id === detail && (plugin.external || configured.has(plugin.id)),
              );
        if (detail !== undefined && !entry) setDetail(undefined);
        function renderGroups() {
          const groups = { builtinPlugins: Array<PluginMetadata>(), localPlugins: Array<PluginMetadata>() };
          for (const plugin of snapshot) {
            if (plugin.external || configured.has(plugin.id))
              groups[plugin.external ? 'localPlugins' : 'builtinPlugins'].push(plugin);
          }
          return (['builtinPlugins', 'localPlugins'] as const).map((label) => (
            <section className={css['catalog-group']!} key={label}>
              <h2>{t(label)}</h2>
              {!groups[label].length && <p className={css['catalog-empty']!}>{t('empty')}</p>}
              {groups[label].map((plugin) => {
                const title = text(plugin.title);
                return (
                  <article key={plugin.id} className={css['catalog-row']}>
                    <button
                      className={css['catalog-description']!}
                      type="button"
                      data-plugin-row={plugin.id}
                      aria-label={t('pluginSettings', { name: title })}
                      disabled={Boolean(pending)}
                      onClick={() => openDetail(plugin.id)}
                    >
                      <PluginArtwork src={plugin.icon} />
                      <PluginCopy title={title} description={text(plugin.description)} />
                    </button>
                    <PluginControls plugin={plugin} title={title} toggle={plugin.external} {...controls} />
                  </article>
                );
              })}
            </section>
          ));
        }
        function openDetail(id: string) {
          setStatus(null);
          setDetail(id);
        }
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
            <MetaText data-plugin-status className={css['catalog-status']!} role="status">
              {outcomeText(status, t, formatError)}
            </MetaText>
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
                {configured.has(entry.id) && renderSlot('settings.plugin', {}, { entryKey: entry.id })}
              </section>
            ) : (
              renderGroups()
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
        const pending = useControls((value) => value);
        const failures = useFailures((value) => value);
        const [status, setStatus] = useState<Outcome>(null);
        const row = { failures, signal, pending, setEnabled, outcome: setStatus, t };
        const controls: PluginMetadata[] = [],
          other: PluginMetadata[] = [];
        const plugins = usePlugins((value) => value);
        for (const plugin of plugins) if (!plugin.external) (plugin.toggle ? controls : other).push(plugin);
        const renderPlugin = (plugin: PluginMetadata) => {
          const title = text(plugin.title);
          return (
            <div
              key={plugin.id}
              className={css[plugin.toggle ? 'builtin-row' : 'builtin-card']}
              data-plugin-inventory={plugin.id}
            >
              <PluginCopy title={title} description={text(plugin.description)} />
              <PluginControls plugin={plugin} title={title} toggle={plugin.toggle} {...row} />
            </div>
          );
        };
        return (
          <div>
            <MetaText data-plugin-status className={css['catalog-status']!} role="status">
              {outcomeText(status, t, formatError)}
            </MetaText>
            {!controls.length && !other.length && <p className={css['catalog-empty']!}>{t('empty')}</p>}
            {controls.map(renderPlugin)}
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
