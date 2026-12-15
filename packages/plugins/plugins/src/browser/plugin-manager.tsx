import css from './style.module.css';
import type { TranslateNS } from '@mini-harness/ui-slots';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { remoteCall } from '@mini-harness/transport/client';
import type { Context } from '@mini-harness/cordis';
import type { PluginMetadata } from '../index.ts';
import { patchSettings } from '@mini-harness/settings';
import { RemoteStore } from '@mini-harness/ui-runtime';
import { createNotifier } from '@mini-harness/ui-runtime';
import { Button, Icon, Switch } from '@mini-harness/ui-primitives';
import { en, zh } from './locale.ts';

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
        const { pending } = useControls((value) => value);
        const failures = useFailures((value) => value);
        const views = useConfiguration((value) => value);
        const [detail, setDetail] = useState<string>();
        const [status, setStatus] = useState<Outcome>(null);
        const close = useCallback(() => setDetail(undefined), []);
        const groups = [
          {
            id: 'builtinPlugins' as const,
            items: snapshot.filter(
              (plugin) => !plugin.external && views.some(({ key }) => key === plugin.id),
            ),
          },
          { id: 'localPlugins' as const, items: snapshot.filter((plugin) => plugin.external) },
        ];
        const entry = groups.flatMap(({ items }) => items).find(({ id }) => id === detail);
        if (detail !== undefined && !entry) setDetail(undefined);
        const root = useRef<HTMLElement>(null);
        const back = useRef<HTMLButtonElement>(null);
        const previous = useRef<string>(undefined);
        const content = useRef<HTMLDivElement>(null);
        useLayoutEffect(() => {
          root.current?.focus();
        }, []);
        useLayoutEffect(() => {
          if (entry) {
            previous.current = entry.id;
            back.current?.focus();
          } else if (previous.current) {
            const row = content.current?.querySelector<HTMLButtonElement>(
              '[data-plugin-row="' + CSS.escape(previous.current) + '"]',
            );
            (row && !row.disabled ? row : root.current)?.focus();
            previous.current = undefined;
          }
        }, [entry?.id]);
        return (
          <section
            id="pluginCatalog"
            ref={root}
            className={css['catalog-page']!}
            tabIndex={-1}
            aria-label={t('pluginCatalog')}
          >
            <header className={css['catalog-header']!} hidden={Boolean(entry)}>
              <h1>{t('plugins')}</h1>
              <p className={css['catalog-intro']!}>{t('introduction')}</p>
            </header>
            <p data-plugin-status className={css['catalog-status']!} role="status">
              {outcomeText(status, t, formatError)}
            </p>
            <div className={css['catalog-content']!} ref={content}>
              {entry ? (
                <section>
                  <Button ref={back} variant="ghost" className={css['catalog-back']!} onClick={close}>
                    <Icon name="chevron" />
                    {t('allPlugins')}
                  </Button>
                  <header className={css['catalog-detail-header']!}>
                    <div className={css['plugin-symbol']!}>
                      <Icon name={entry.icon ?? 'plugin'} />
                    </div>
                    <h1>{text(entry.title)}</h1>
                    <p>{text(entry.description)}</p>
                  </header>
                  <p>{t(failures.has(entry.id) ? 'failed' : entry.state)}</p>
                  <p>{failures.get(entry.id) ?? entry.error}</p>
                  {views.some(({ key }) => key === entry.id) &&
                    renderSlot('settings.plugin', {}, { entryKey: entry.id })}
                </section>
              ) : (
                groups.map((group) => (
                  <section className={css['catalog-group']!} key={group.id}>
                    <h2>{t(group.id)}</h2>
                    {!group.items.length && <p className={css['catalog-empty']!}>{t('empty')}</p>}
                    {group.items.map((plugin) => {
                      const description = failures.get(plugin.id) ?? plugin.error ?? text(plugin.description);
                      return (
                        <article className={css['catalog-row']!} key={plugin.id}>
                          <button
                            className={css['catalog-description']!}
                            type="button"
                            data-plugin-row={plugin.id}
                            aria-label={t('pluginSettings', { name: text(plugin.title) })}
                            disabled={Boolean(pending)}
                            onClick={() => {
                              setStatus(null);
                              setDetail(plugin.id);
                            }}
                          >
                            <span className={css['plugin-symbol']!}>
                              <Icon name={plugin.icon ?? 'plugin'} />
                            </span>
                            <span>
                              <strong>{text(plugin.title)}</strong>
                              <small>
                                {t(failures.has(plugin.id) ? 'failed' : plugin.state)}
                                {description ? ' · ' + description : ''}
                              </small>
                            </span>
                          </button>
                          {plugin.external && plugin.toggle && (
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
        const pending = useControls((value) => value.pending);
        const failures = useFailures((value) => value);
        const [status, setStatus] = useState<Outcome>(null);
        return (
          <div>
            <p data-plugin-status className={css['catalog-status']!} role="status">
              {outcomeText(status, t, formatError)}
            </p>
            {!builtin.length && <p className={css['catalog-empty']!}>{t('empty')}</p>}
            {[true, false].map((toggle) => {
              const items = builtin.filter((plugin) => plugin.toggle === toggle);
              if (!items.length) return null;
              return (
                <section className={css['builtin-group']!} key={String(toggle)}>
                  {!toggle && (
                    <>
                      <h4>{t('otherBuiltins')}</h4>
                      <p className={css['builtin-guidance']!}>{t('builtinGuidance')}</p>
                    </>
                  )}
                  <div className={toggle ? undefined : css['builtin-grid']}>
                    {items.map((plugin) => {
                      const state = failures.has(plugin.id) ? 'failed' : plugin.state;
                      const error = failures.get(plugin.id) ?? plugin.error;
                      return (
                        <div
                          className={css['builtin-row']!}
                          data-plugin-inventory={plugin.id}
                          key={plugin.id}
                        >
                          <div>
                            <strong>{text(plugin.title)}</strong>
                            {plugin.description && <small>{text(plugin.description)}</small>}
                            {(state !== 'ready' || error) && (
                              <small>
                                {state !== 'ready' && t(state)}
                                {state !== 'ready' && error && ' · '}
                                {error}
                              </small>
                            )}
                          </div>
                          {toggle && (
                            <Toggle
                              plugin={plugin}
                              title={text(plugin.title)}
                              signal={signal}
                              pending={pending}
                              setEnabled={setEnabled}
                              outcome={setStatus}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        );
      },
    ),
  );
};
