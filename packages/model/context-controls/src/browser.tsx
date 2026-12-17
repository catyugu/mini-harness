import css from './style.module.css';
import { useState } from 'react';
import type { Translate } from '@mini-harness/ui-slots';
import type { ModelDirectory } from '@mini-harness/models/shared';
import type { SettingsFieldSpec, SettingsFieldState } from '@mini-harness/plugin-configuration/client';
import { Button, ConfigField, Switch } from '@mini-harness/ui-primitives';
import { ratioIssue, type ContextSettings } from '@mini-harness/context-management/shared';

const ratios = ['triggerRatio', 'targetRatio', 'retainRatio'] as const;
type Field = keyof ContextSettings;
export const contextFields: readonly SettingsFieldSpec<Field>[] = [
  {
    field: 'autoCompact',
    format: (value) => String(value),
    parse: (text) =>
      text === 'true' || text === 'false' ? { kind: 'set', value: text === 'true' } : undefined,
  },
  ...ratios.map((field) => ({
    field,
    format: (value: unknown) => (typeof value === 'number' ? String(Number((value * 100).toFixed(4))) : ''),
    parse: (text: string) => {
      const value = Number(text) / 100;
      return text.trim() && value > 0 && value < 1 ? { kind: 'set' as const, value } : undefined;
    },
  })),
  {
    field: 'summaryModel',
    format: (value) => JSON.stringify(value ?? null),
    parse: (text) => ({ kind: 'set', value: JSON.parse(text) }),
  },
];
export function contextValues(fields: Readonly<Record<Field, SettingsFieldState>>): ContextSettings {
  return {
    autoCompact: fields.autoCompact.text === 'true',
    triggerRatio: Number(fields.triggerRatio.text) / 100,
    targetRatio: Number(fields.targetRatio.text) / 100,
    retainRatio: Number(fields.retainRatio.text) / 100,
    summaryModel: JSON.parse(fields.summaryModel.text) as ContextSettings['summaryModel'],
  };
}

export function ContextFields({
  fields,
  models,
  edit,
  t,
}: {
  fields: Readonly<Record<Field, SettingsFieldState>>;
  models: ModelDirectory;
  edit(field: Field, value: string): void;
  t: Translate<keyof typeof contextControlLabels.en | 'apply' | 'restore'>;
}) {
  const choices = [
    { value: 'null', label: t('currentModel') },
    ...models.models
      .filter((model) => model.configured)
      .map((model) => ({
        value: JSON.stringify({ provider: model.provider, id: model.id }),
        label: (model.providerName ?? model.provider) + ' / ' + model.name,
      })),
  ];
  const selected = fields.summaryModel.text;
  if (!choices.some(({ value }) => value === selected)) {
    const model = JSON.parse(selected) as NonNullable<ContextSettings['summaryModel']>;
    choices.push({ value: selected, label: model.provider + ' / ' + model.id });
  }
  return (
    <>
      <h4>{t('compaction')}</h4>
      <label className={css['auto-compact']}>
        <span>{t('autoCompact')}</span>
        <Switch
          label={t('autoCompact')}
          checked={fields.autoCompact.text === 'true'}
          onChange={(value) => edit('autoCompact', String(value))}
        />
      </label>
      {ratios.map((key) => (
        <ConfigField
          key={key}
          label={t(key)}
          type="number"
          min={0.1}
          max={99.9}
          step="0.1"
          value={fields[key].text}
          invalid={fields[key].invalid}
          onChange={(text) => edit(key, text)}
        />
      ))}
      <ConfigField
        label={t('summaryModel')}
        value={selected}
        choices={choices}
        onChange={(text) => edit('summaryModel', text)}
      />
    </>
  );
}

/** A conversation's unsaved popover controls; accepted settings stay with the domain owner. */
export function ContextSettingsForm({
  t,
  formatError,
  initial,
  signal,
  write,
  restore,
  canRestore,
  models,
}: {
  t: Translate<keyof typeof contextControlLabels.en | 'apply' | 'restore'>;
  formatError(error: unknown): string;
  initial: ContextSettings;
  signal: AbortSignal;
  write(value: ContextSettings): Promise<Readonly<ContextSettings>>;
  restore(): Promise<Readonly<ContextSettings>>;
  canRestore: boolean;
  models: ModelDirectory;
}) {
  const fieldsOf = (values: ContextSettings) =>
    Object.fromEntries(
      contextFields.map((spec) => [
        spec.field,
        { text: spec.format(values[spec.field]), overridden: false, invalid: false },
      ]),
    ) as Record<Field, SettingsFieldState>;
  const [fields, setFields] = useState(() => fieldsOf(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const draft = contextValues(fields);
  const invalid = Boolean(ratioIssue(draft));
  async function submit(operation: () => Promise<Readonly<ContextSettings>>) {
    if (signal.aborted || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const accepted = await operation();
      if (!signal.aborted) setFields(fieldsOf(accepted));
    } catch (failure) {
      if (!signal.aborted) setError(failure);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  return (
    <section className={css['context-settings']}>
      <fieldset className={css['context-fields']} disabled={busy}>
        <ContextFields
          fields={fields}
          models={models}
          t={t}
          edit={(field, text) => {
            setFields({ ...fields, [field]: { text, overridden: false, invalid: false } });
          }}
        />
        <div className={css['context-actions']}>
          <Button variant="primary" disabled={invalid} onClick={() => void submit(() => write(draft))}>
            {t('apply')}
          </Button>
          <Button disabled={!canRestore} onClick={() => void submit(restore)}>
            {t('restore')}
          </Button>
        </div>
      </fieldset>
      {invalid && <p role="status">{t('ratioIssue')}</p>}
      {error ? <p role="alert">{formatError(error)}</p> : null}
    </section>
  );
}

export const contextControlLabels = {
  en: {
    compaction: 'Compaction',
    saved: 'Saved',
    autoCompact: 'Auto compaction',
    triggerRatio: 'Trigger threshold (%)',
    targetRatio: 'Target threshold (%)',
    retainRatio: 'Retain ratio (%)',
    summaryModel: 'Summary model',
    currentModel: 'Current model',
    ratioIssue: 'Use 0 < retain < target < trigger < 100%.',
  },
  zh: {
    compaction: '上下文压缩',
    saved: '已保存',
    autoCompact: '自动压缩',
    triggerRatio: '触发阈值（%）',
    targetRatio: '目标阈值（%）',
    retainRatio: '保留比例（%）',
    summaryModel: '摘要模型',
    currentModel: '当前模型',
    ratioIssue: '请使用 0 < 保留 < 目标 < 触发 < 100%。',
  },
} as const;

declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    'context-settings': keyof typeof contextControlLabels.en;
  }
}
