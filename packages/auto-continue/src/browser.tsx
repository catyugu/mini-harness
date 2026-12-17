import type {} from '@mini-harness/settings/client';
import { useState } from 'react';
import type { Context } from '@mini-harness/cordis';
import type { SelectionPort } from '@mini-harness/session-selection/client';
import { Button, Menu, ConfigField, SettingsForm, Switch } from '@mini-harness/ui-primitives';
import {
  clientConfig,
  SettingsFormModel,
  settingsNumberField,
  settingsTextField,
  type SettingsFieldSpec,
} from '@mini-harness/plugin-configuration/client';
import { createResourceProvider, createNotifier } from '@mini-harness/ui-runtime';
import { ConfigSchema, continuation, modes, type Mode } from './shared.ts';
import { en, zh } from './browser/locale.ts';

declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'auto-continue': keyof typeof en;
  }
}
const locale = 'auto-continue';
type Field = keyof typeof ConfigSchema.properties;
const fields = (Object.keys(ConfigSchema.properties) as Field[]).map((field): SettingsFieldSpec<Field> => {
  const type = field === 'defaultMode' ? 'string' : ConfigSchema.properties[field].type;
  if (type === 'boolean')
    return { field, format: String, parse: (text) => ({ kind: 'set', value: text === 'true' }) };
  return type === 'integer' ? settingsNumberField(field) : settingsTextField(field);
});
function settings(ctx: Context, config: ReturnType<typeof clientConfig<typeof ConfigSchema>>) {
  const form = new SettingsFormModel(config, fields, ctx.fiber.signal);
  ctx.miniSlots.inject('settings.plugin', () =>
    ctx.miniSlots.register(
      { name: 'settings.plugin', key: config.id, locale, store: form },
      function Configuration({ useStore, actions, t, formatError }) {
        const state = useStore((value) => value);
        return (
          <SettingsForm
            state={state}
            onSave={actions.save}
            onRestore={actions.restore}
            onDiscard={actions.discard}
            formatError={formatError}
            labels={{ save: t('save'), saved: t('saved'), restore: t('restore') }}
          >
            {fields.map(({ field }) => {
              const { text, invalid } = state.fields[field];
              const type = field === 'defaultMode' ? 'string' : ConfigSchema.properties[field].type;
              if (type === 'boolean')
                return (
                  <label key={field}>
                    {t(field)}{' '}
                    <Switch
                      label={t(field)}
                      checked={text === 'true'}
                      onChange={(value) => actions.edit(field, String(value))}
                    />
                  </label>
                );
              return (
                <ConfigField
                  key={field}
                  name={field}
                  label={t(field)}
                  value={text}
                  invalid={invalid}
                  type={type === 'integer' ? 'number' : 'text'}
                  {...(field === 'defaultMode'
                    ? { choices: modes.map((value) => ({ value, label: t(value) })) }
                    : {})}
                  onChange={(value) => actions.edit(field, value)}
                />
              );
            })}
          </SettingsForm>
        );
      },
    ),
  );
}
function setup(ctx: Context) {
  ctx.locale.register(locale, { en, zh });
  const config = clientConfig(ctx, ConfigSchema);
  settings(ctx, config);
  const selection: SelectionPort = ctx.miniSelection;
  const drafts = new Map<string, Mode>();
  const { subscribe, notify } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const draft = { getSnapshot: () => drafts.get(selection.selectedWorkspace ?? ''), subscribe };
  ctx.effect(() => selection.subscribe(notify));
  ctx.on('conversation/draft-options', (workspace, options) => {
    const mode = drafts.get(workspace);
    if (mode !== undefined) options[locale] = mode;
  });
  ctx.on('conversation/created', (workspace, options) => {
    if (options[locale] === drafts.get(workspace) && drafts.delete(workspace)) notify();
  });
  const remote = ctx['remote.continuation'];
  const resources = createResourceProvider(
    { key: (id: string) => id, load: (id, signal) => remote.read({ id }, signal) },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );
  ctx.miniProjections.register(locale, {
    sync: (_, reconnect, id) => resources.invalidate((key) => reconnect || !id || id === key),
  });
  ctx.miniProjections.register('plugins', { sync: () => resources.invalidate() });
  ctx.miniSlots.inject('conversation.composer', () =>
    ctx.miniSlots.register(
      {
        name: 'conversation.composer',
        id: locale,
        locale,
        inject: (id) => ({
          hooks: { policy: resources.source(id), draft, config },
          change: (action: Mode) => {
            if (id)
              void remote
                .change({ id, action }, ctx.fiber.signal)
                .catch((error) => ctx.emit('conversation/feedback', error));
            else if (selection.selectedWorkspace) {
              drafts.set(selection.selectedWorkspace, action);
              notify();
            }
          },
        }),
      },
      function ModeMenu({ scopeId, usePolicy, useDraft, useConfig, change, t }) {
        const [open, setOpen] = useState(false);
        const policy = usePolicy((s) => s.data);
        const selected = useDraft((value) => value);
        const defaultMode = useConfig((value) => value.config.defaultMode);
        const mode = scopeId === undefined ? (selected ?? defaultMode) : policy?.mode;
        if (!mode) return null;
        const label = t('title') + ' · ' + t(mode) + (policy?.pending ? ' · ' + t('pending') : '');
        return (
          <Menu
            open={open}
            onClose={() => setOpen(false)}
            side="top"
            autoFocus
            label={label}
            selectedId={mode}
            items={modes.map((id) => ({ id, label: t(id) }))}
            onSelect={(id) => change(id as (typeof modes)[number])}
            anchor={
              <Button
                icon="refresh"
                label={label}
                aria-expanded={open}
                aria-haspopup="menu"
                aria-pressed={Boolean(policy?.pending || mode === 'loop')}
                onClick={() => setOpen(!open)}
              />
            }
          />
        );
      },
    ),
  );
}
export default {
  inject: {
    'remote.continuation': continuation,
    miniProjections: null,
    miniSlots: null,
    miniConfig: null,
    miniSelection: null,
    locale: null,
  },
  apply: setup,
};
