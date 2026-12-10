import { useState } from 'react';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { ModelPickerProps } from '@mini-harness/client-models/browser/api';
import type { SlotOutlet, SlotViewProps, Translate } from '@mini-harness/ui-slots/browser/api';
import { Button } from '@mini-harness/ui-components';
import { ratioIssue, type ContextSettings } from '@mini-harness/context-management/state';
import { en, zh } from './locale.ts';

const ratios = ['triggerRatio', 'targetRatio', 'retainRatio'] as const;

export function ContextSettingsForm({
  picker,
  t,
  disabled = false,
  reason,
  formatError,
  initial,
  signal,
  write,
  restore,
  canRestore = true,
}: {
  picker: SlotOutlet<SlotViewProps & ModelPickerProps>;
  t: Translate<keyof typeof import('./locale.ts').en | 'apply' | 'restore'>;
  disabled?: boolean;
  reason?: unknown;
  formatError(error: unknown): string;
  initial: ContextSettings;
  signal: AbortSignal;
  write(value: ContextSettings): Promise<Readonly<ContextSettings>>;
  restore(): Promise<Readonly<ContextSettings>>;
  canRestore?: boolean;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  async function submit(operation: () => Promise<Readonly<ContextSettings>>) {
    if (signal.aborted || busy || disabled) return;
    setBusy(true);
    setError(undefined);
    try {
      const accepted = await operation();
      if (!signal.aborted) {
        setDraft(accepted);
      }
    } catch (failure) {
      if (!signal.aborted) setError(failure);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  return (
    <section className="context-settings">
      <h4>{t('compaction')}</h4>
      <fieldset className="context-fields" disabled={busy || disabled}>
        <label className="ui-field ui-field-compact">
          <span>{t('autoCompact')}</span>
          <input
            type="checkbox"
            role="switch"
            name="autoCompact"
            aria-label={t('autoCompact')}
            className="toggle"
            checked={draft.autoCompact}
            onChange={({ currentTarget }) => {
              const checked = currentTarget.checked;
              setDraft({ ...draft, autoCompact: checked });
            }}
          />
        </label>
        {ratios.map((key) => (
          <label key={key} className="ui-field ui-field-compact">
            <span>{t(key)}</span>
            <input
              type="number"
              aria-label={t(key)}
              min={0.1}
              max={99.9}
              step="0.1"
              value={Number.isFinite(draft[key]) ? Number((draft[key] * 100).toFixed(4)) : ''}
              onChange={({ currentTarget }) =>
                setDraft({ ...draft, [key]: currentTarget.valueAsNumber / 100 })
              }
            />
          </label>
        ))}
        <div className="ui-field ui-field-compact">
          <span>{t('summaryModel')}</span>
          <Slot
            outlet={picker}
            signal={signal}
            owner={{
              choice: draft.summaryModel,
              label: t('summaryModel'),
              emptyLabel: t('currentModel'),
              select: (summaryModel) => setDraft({ ...draft, summaryModel }),
              clear: () => setDraft({ ...draft, summaryModel: null }),
            }}
          />
        </div>
        <div className="context-actions ui-stack">
          <Button
            variant="primary"
            onClick={() =>
              void submit(async () => {
                const issue = ratioIssue(draft);
                if (issue) throw { en: en.ratioIssue, zh: zh.ratioIssue };
                return write(draft);
              })
            }
          >
            {t('apply')}
          </Button>
          <Button disabled={!canRestore} onClick={() => void submit(restore)}>
            {t('restore')}
          </Button>
        </div>
      </fieldset>
      {reason ? <p className="hint">{formatError(reason)}</p> : null}
      <p className="hint form-error" role="alert" hidden={!error}>
        {error ? formatError(error) : null}
      </p>
    </section>
  );
}
