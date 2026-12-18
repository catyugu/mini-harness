import css from './style.module.css';
import type { ComponentProps, ReactNode } from 'react';
import type { Context } from '@mini-harness/cordis';
import {
  clientConfig,
  SettingsFormModel,
  settingsNumberField,
  settingsTextField,
} from '@mini-harness/config-editor/client';
import { createResourceProvider } from '@mini-harness/ui-runtime';
import { ConfigField, SettingsForm } from '@mini-harness/ui-primitives';
import { ConfigSchema, shellLimits, terminalRemote } from '@mini-harness/terminal/shared';
import { en, zh } from './locale.ts';

type ApprovalFields = Pick<
  ComponentProps<typeof SettingsForm>,
  'state' | 'onSave' | 'onDiscard' | 'children'
> & {
  onRestore(): void;
};

declare module '@mini-harness/ui-slots' {
  interface SlotMap {
    'terminal.approval': {
      kind: 'single';
      scope: 'root';
      props: { renderForm(fields: ApprovalFields): ReactNode };
    };
  }
}

function registerConfiguration(ctx: Context) {
  const remote = ctx['remote.terminal'];
  ctx.locale.register('terminal-settings', { en, zh });
  const configuration = clientConfig(ctx, ConfigSchema);
  const resources = createResourceProvider(
    {
      key: (id: string) => id,
      load: (_, signal) =>
        remote.dialects({}, signal).then(
          (shells) => ({ shells }),
          (error: unknown) => ({ error }),
        ),
    },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );
  const { id } = configuration;
  const dialects = resources.acquire(id, ctx.fiber.signal);
  ctx.effect(() => ctx.miniConfig.resolve(id).subscribe(() => void resources.refresh(id)));

  const form = new SettingsFormModel(
    configuration,
    [settingsTextField('shell'), settingsNumberField('timeoutMs'), settingsNumberField('maxOutputBytes')],
    ctx.fiber.signal,
  );
  ctx.miniSlots.inject('settings.plugin', () =>
    ctx.miniSlots.register(
      {
        name: 'settings.plugin',
        key: configuration.id,
        children: { 'terminal.approval': { kind: 'single', scope: 'root' } },
        locale: 'terminal-settings',
        inject: () => ({ hooks: { dialects } }),
        store: form,
      },
      function TerminalConfiguration({ renderSlot, useStore, actions, useDialects, t, formatError }) {
        const state = useStore((value) => value);
        const result = useDialects(({ data }) => data);
        const shells = result && 'shells' in result ? result.shells : undefined;
        if (!shells)
          return (
            <p className={css.hint!} role="status">
              {result && 'error' in result && result.error
                ? formatError(result.error)
                : t('loadingInterpreters')}
            </p>
          );
        const selected = state.fields.shell.text;
        const current = selected || shells.find((shell) => shell.native)?.id;
        const limits = [
          ['timeoutMs', shellLimits.timeoutMs],
          ['maxOutputBytes', shellLimits.maxOutputBytes],
        ] as const;
        const renderForm = (approval?: ApprovalFields) => {
          const other = approval?.state;
          const dirty = state.dirty || !!other?.dirty;
          const saving = state.saving || !!other?.saving;
          return (
            <SettingsForm
              state={{
                dirty,
                saving,
                writable: state.writable && (other?.writable ?? true),
                invalid: state.invalid || !!other?.invalid,
                saved: !dirty && !saving && (state.saved || !!other?.saved),
                reason: state.reason ?? other?.reason,
                error: state.error ?? other?.error,
              }}
              onSave={() => {
                if (state.invalid || other?.invalid || saving) return;
                if (state.dirty) void actions.save();
                if (approval?.state.dirty) approval.onSave();
              }}
              onRestore={() => {
                void actions.restore();
                approval?.onRestore();
              }}
              onDiscard={() => {
                actions.discard();
                approval?.onDiscard();
              }}
              formatError={formatError}
              labels={{ save: t('saveConfiguration'), saved: t('saved'), restore: t('restoreDefaults') }}
            >
              <p className={css.hint!}>{t('permissions')}</p>
              <ConfigField
                name="shell"
                label={t('defaultInterpreter')}
                value={current ?? ''}
                onChange={(value) => actions.edit('shell', value)}
                choices={[
                  ...(!current ? [{ value: '', label: t('noShell') }] : []),
                  ...shells.map(({ id, title, executable }) => ({
                    value: id,
                    label: title + (executable ? '' : t('unavailableSuffix')),
                  })),
                ]}
                disabled={!shells.length}
              />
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
                  invalid={state.fields[key].invalid}
                  onChange={(value) => actions.edit(key, value)}
                />
              ))}
              {approval?.children}
            </SettingsForm>
          );
        };
        return renderSlot('terminal.approval', { renderForm }, { fallback: renderForm() });
      },
    ),
  );
}
export default {
  inject: { 'remote.terminal': terminalRemote, miniSlots: null, miniConfig: null, locale: null },
  apply: registerConfiguration,
};
