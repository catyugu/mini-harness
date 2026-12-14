import type {} from '@mini-harness/settings/client';
import { useState } from 'react';
import type { Context } from '@mini-harness/cordis';
import type { SelectionPort } from '@mini-harness/conversation/client';
import { Button, Menu, MenuItemButton, ConfigField, SettingsForm, Switch } from '@mini-harness/ui-primitives';
import {
  clientConfig,
  SettingsFormModel,
  createResourceProvider,
  createNotifier,
  settingsNumberField,
  settingsTextField,
  type SettingsFieldSpec,
} from '@mini-harness/ui-runtime';
import { ConfigSchema, continuation, modes, type Mode } from './index.ts';

const en = {
  title: 'Auto continue',
  off: 'Off',
  recovery: 'Recovery only',
  loop: 'Autonomous loop',
  pause: 'Pause',
  resume: 'Resume',
  paused: 'Paused',
  pending: 'Scheduled',
  defaultMode: 'Default mode',
  graceMs: 'Grace period (ms)',
  cooldownMs: 'Retry cooldown (ms)',
  maxBackoffMs: 'Maximum delay (ms)',
  maxRetries: 'Recovery attempts',
  resumeOnStartup: 'Recover on startup',
  resumeWindowMs: 'Startup window (ms)',
  resumeSubagents: 'Recover subagents',
  maxLoopIterations: 'Loop limit',
  continuePrompt: 'Recovery prompt',
  loopPrompt: 'Loop prompt',
  stopMarker: 'Completion marker',
  save: 'Apply',
  saved: 'Saved',
  restore: 'Restore default',
};
const zh: Record<keyof typeof en, string> = {
  title: '自动继续',
  off: '关闭',
  recovery: '仅故障恢复',
  loop: '自主循环',
  pause: '暂停',
  resume: '恢复',
  paused: '已暂停',
  pending: '等待继续',
  defaultMode: '默认模式',
  graceMs: '宽限期（毫秒）',
  cooldownMs: '重试冷却（毫秒）',
  maxBackoffMs: '最长退避（毫秒）',
  maxRetries: '恢复次数',
  resumeOnStartup: '启动时恢复',
  resumeWindowMs: '启动恢复窗口（毫秒）',
  resumeSubagents: '恢复子代理',
  maxLoopIterations: '循环上限',
  continuePrompt: '恢复提示词',
  loopPrompt: '循环提示词',
  stopMarker: '完成标记',
  save: '应用',
  saved: '已保存',
  restore: '恢复默认',
};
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
          change: (action: Parameters<typeof remote.change>[0]['action']) => {
            if (id)
              void remote
                .change({ id, action }, ctx.fiber.signal)
                .catch((error) => ctx.emit('conversation/feedback', error));
            else if (selection.selectedWorkspace && action !== 'pause' && action !== 'resume') {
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
        const action = policy?.paused ? 'resume' : 'pause';
        const label =
          t('title') +
          ' · ' +
          t(mode) +
          (policy?.paused ? ' · ' + t('paused') : policy?.pending ? ' · ' + t('pending') : '');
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
                aria-pressed={Boolean(policy?.pending || (!policy?.paused && mode === 'loop'))}
                onClick={() => setOpen(!open)}
              />
            }
          >
            {scopeId !== undefined && (
              <MenuItemButton
                onClick={() => {
                  change(action);
                  setOpen(false);
                }}
              >
                {t(action)}
              </MenuItemButton>
            )}
          </Menu>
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
