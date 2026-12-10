import { useState } from 'react';
import { ModelPicker } from '@mini-harness/client-models/browser/model-picker';
import type { Context } from 'mini-harness/cordis';
import { Button } from '@mini-harness/ui-components';
import { ratioIssue, type ContextSettings } from '@mini-harness/context-management/state';

const ratios = [
  ['triggerRatio', 'Trigger threshold (%)'],
  ['targetRatio', 'Target threshold (%)'],
  ['retainRatio', 'Retain ratio (%)'],
] as const;

export function ContextSettingsForm({
  models,
  initial,
  signal,
  write,
  restore,
  canRestore = true,
}: {
  models: Context['miniModels'];
  initial: ContextSettings;
  signal: AbortSignal;
  write(value: ContextSettings): Promise<void>;
  restore(): Promise<ContextSettings>;
  canRestore?: boolean;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(operation: () => Promise<void>) {
    if (signal.aborted || busy) return;
    setBusy(true);
    setError('');
    try {
      await operation();
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  return (
    <section className="context-settings">
      <h4>Compaction</h4>
      <fieldset className="context-fields" disabled={busy}>
        <label className="ui-field ui-field-compact">
          <span>Auto compaction</span>
          <input
            type="checkbox"
            role="switch"
            name="Auto compaction"
            aria-label="Auto compaction"
            className="toggle"
            checked={draft.autoCompact}
            onChange={({ currentTarget }) => {
              const checked = currentTarget.checked;
              setDraft({ ...draft, autoCompact: checked });
            }}
          />
        </label>
        {ratios.map(([key, label]) => (
          <label key={key} className="ui-field ui-field-compact">
            <span>{label}</span>
            <input
              type="number"
              aria-label={label}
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
          <span>Summary model</span>
          <ModelPicker
            catalog={models}
            choice={draft.summaryModel}
            label="Summary model"
            emptyLabel="Current model"
            signal={signal}
            select={(summaryModel) => setDraft({ ...draft, summaryModel })}
            clear={() => setDraft({ ...draft, summaryModel: null })}
          />
        </div>
        <div className="context-actions ui-stack">
          <Button
            variant="primary"
            onClick={() =>
              void submit(async () => {
                const issue = ratioIssue(draft);
                if (issue) throw new Error(issue);
                await write(draft);
              })
            }
          >
            Apply
          </Button>
          <Button
            disabled={!canRestore}
            onClick={() =>
              void submit(async () => {
                const defaults = await restore();
                if (!signal.aborted) setDraft(defaults);
              })
            }
          >
            Restore Default
          </Button>
        </div>
      </fieldset>
      <p className="hint form-error" role="alert" hidden={!error}>
        {error}
      </p>
    </section>
  );
}
