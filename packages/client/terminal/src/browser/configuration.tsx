import css from './style.module.css';
import type { Context } from '@catyugu/mini-harness/cordis';
import {
  clientConfig,
  SettingsFormModel,
  settingsNumberField,
  settingsTextField,
} from '@mini-harness/ui-runtime/config';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import { ConfigField, SettingsForm } from '@mini-harness/ui-primitives';
import { ConfigSchema } from '@mini-harness/terminal/config';
import { terminalEndpoints } from '@mini-harness/terminal/endpoints';
import { defaultShell, type ShellInfo } from '@mini-harness/terminal/dialects';
import { shellLimits } from '@mini-harness/terminal/limits';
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

  const form = new SettingsFormModel(
    configuration,
    [
      settingsTextField('shell'),
      settingsNumberField('timeoutMs'),
      settingsNumberField('maxOutputBytes'),
      {
        field: 'executables',
        format: (value) => JSON.stringify(value ?? {}),
        parse: (text) => ({
          kind: 'set',
          value: Object.fromEntries(
            Object.entries(JSON.parse(text) as Record<string, string>)
              .map(([id, path]) => [id, path.trim()])
              .filter(([, path]) => path),
          ),
        }),
      },
    ],
    ctx.fiber.signal,
  );
  ctx.miniSlots.inject('settings.plugin', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.plugin',
        key: configuration.id,
        locale: 'terminal-settings',
        inject: () => ({ hooks: { dialects } }),
        store: form,
      },
      function TerminalConfiguration({ useStore, actions, useDialects, t, formatError }) {
        const state = useStore((value) => value);
        const { shells, error } = useDialects((value) => value);
        if (!shells)
          return (
            <p className={css.hint!} role="status">
              {error ? formatError(error) : t('loadingInterpreters')}
            </p>
          );
        const executables = JSON.parse(state.fields.executables.text) as Record<string, string>;
        const limits = [
          ['timeoutMs', shellLimits.timeoutMs],
          ['maxOutputBytes', shellLimits.maxOutputBytes],
        ] as const;
        return (
          <SettingsForm
            state={state}
            onSave={actions.save}
            onRestore={actions.restore}
            onDiscard={actions.discard}
            formatError={formatError}
            labels={{ save: t('saveConfiguration'), saved: t('saved'), restore: t('restore') }}
          >
            <p className={css.hint!}>{t('permissions')}</p>
            <ConfigField
              name="shell"
              label={t('defaultInterpreter')}
              value={state.fields.shell.text}
              overridden={state.fields.shell.overridden}
              resetLabel={t('restore')}
              onReset={() => actions.resetField('shell')}
              onChange={(value) => actions.edit('shell', value)}
              choices={[
                { value: defaultShell, label: t('platformDefault') },
                ...shells.map(({ id, title, executable }) => ({
                  value: id,
                  label: title + (executable ? '' : t('unavailableSuffix')),
                })),
              ]}
            />
            {shells.map(({ id, title, executable }) => (
              <ConfigField
                key={id}
                label={title}
                name={id}
                description={t(executable ? 'detectedExecutable' : 'notFound')}
                value={executables[id] ?? ''}
                placeholder={executable ?? t('notFound')}
                onChange={(value) =>
                  actions.edit('executables', JSON.stringify({ ...executables, [id]: value }))
                }
              />
            ))}
            {limits.map(([key, { minimum, maximum }]) => (
              <ConfigField
                key={key}
                label={t(key)}
                name={key}
                description={t(key === 'timeoutMs' ? 'timeoutDescription' : 'outputDescription')}
                type="number"
                min={minimum}
                max={maximum}
                value={state.fields[key].text}
                overridden={state.fields[key].overridden}
                invalid={state.fields[key].invalid}
                resetLabel={t('restore')}
                onReset={() => actions.resetField(key)}
                onChange={(value) => actions.edit(key, value)}
              />
            ))}
          </SettingsForm>
        );
      },
    ),
  );
}
export default { inject: ['miniSlots', 'miniConfig', 'locale'], apply: registerConfiguration };
