import './configuration.css';
import type { Context } from 'mini-harness/cordis';
import { clientConfig } from '@mini-harness/ui-runtime/config';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import { ConfigurationForm, Field, Select } from '@mini-harness/ui-components';
import { ConfigSchema } from '@mini-harness/terminal/config';
import { terminalEndpoints } from '@mini-harness/terminal/endpoints';
import { defaultShell, type ShellInfo } from '@mini-harness/terminal/dialects';
import { shellLimits } from '@mini-harness/terminal/limits';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { en, zh } from './locale.ts';

function registerConfiguration(ctx: Context) {
  ctx.locale.register('terminal-settings', { en, zh });
  const configuration = clientConfig(ctx, ConfigSchema);
  let status: { shells?: ShellInfo[]; error?: unknown } = {};
  const notifications = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const dialects = {
    getSnapshot: () => status,
    subscribe: notifications.subscribe,
  };
  const publish = (value: typeof status) => {
    status = value;
    notifications.notify();
  };
  void remoteCall(ctx, terminalEndpoints.dialects, {})
    .then((shells) => publish({ shells }))
    .catch((error: unknown) => {
      if (!ctx.fiber.signal.aborted) publish({ error });
    });
  const View = ctx.miniSlots.bind(
    (_owner: Observable<SlotViewProps>) => ({
      hooks: { config: configuration, dialects },
      save: configuration.save,
      restore: configuration.restore,
    }),
    function TerminalConfiguration({ signal, useConfig, useDialects, save, restore, t, formatError }) {
      const state = useConfig((value) => value);
      const { shells, error } = useDialects((value) => value);
      if (!shells)
        return (
          <p className="hint" role="status">
            {error ? formatError(error) : t('loadingInterpreters')}
          </p>
        );
      const limits = [
        ['timeoutMs', shellLimits.timeoutMs],
        ['maxOutputBytes', shellLimits.maxOutputBytes],
      ] as const;
      return (
        <ConfigurationForm
          formatError={formatError}
          snapshot={state}
          className="shell-config"
          signal={signal}
          disabled={!state.editable}
          reason={state.reason}
          restore={restore}
          labels={{ save: t('saveConfiguration'), saved: t('saved'), restore: t('restore') }}
          save={(data, version) =>
            save(
              {
                shell: shells.find(({ id }) => id === data.get('shell'))?.id ?? defaultShell,
                executables: Object.fromEntries(
                  shells.map(({ id }) => [id, String(data.get(id)).trim()]).filter(([, path]) => path),
                ),
                timeoutMs: Number(data.get('timeoutMs')),
                maxOutputBytes: Number(data.get('maxOutputBytes')),
              },
              version,
            )
          }
        >
          {(config) => (
            <>
              <p className="hint">{t('permissions')}</p>
              <Field label={t('defaultInterpreter')}>
                <Select
                  signal={signal}
                  label={t('defaultInterpreter')}
                  name="shell"
                  defaultValue={config.shell}
                  options={[
                    { value: defaultShell, label: t('platformDefault') },
                    ...shells.map(({ id, title, executable }) => ({
                      value: id,
                      label: title + (executable ? '' : t('unavailableSuffix')),
                    })),
                  ]}
                />
              </Field>
              <div className="ui-stack">
                {shells.map(({ id, title, executable }) => (
                  <Field
                    key={id}
                    label={title}
                    description={t(executable ? 'detectedExecutable' : 'notFound')}
                  >
                    <input
                      type="text"
                      name={id}
                      defaultValue={config.executables?.[id] ?? ''}
                      placeholder={executable ?? t('notFound')}
                    />
                  </Field>
                ))}
              </div>
              {limits.map(([key, { minimum, maximum }]) => (
                <Field
                  key={key}
                  label={t(key)}
                  description={t(key === 'timeoutMs' ? 'timeoutDescription' : 'outputDescription')}
                >
                  <input
                    type="number"
                    name={key}
                    required
                    min={minimum}
                    max={maximum}
                    defaultValue={config[key]}
                  />
                </Field>
              ))}
            </>
          )}
        </ConfigurationForm>
      );
    },
    'terminal-settings',
  );
  ctx.miniSlots.register('plugins.row.config', View, { key: configuration.id });
}
export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: registerConfiguration };
