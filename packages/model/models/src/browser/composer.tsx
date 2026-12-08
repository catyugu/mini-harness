import { useSyncExternalStore } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { ThinkingLevel } from '@mini-harness/llm/vocabulary';
import { ChoicePicker } from '@mini-harness/ui-components';
import { thinkingPreference } from '../shared/selection.ts';
import { ModelPicker, type ModelPickerHandle } from './model-picker-view.tsx';
import { previewModel } from './selection.ts';

const thinkingLabels: Record<ThinkingLevel, string> = {
  off: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
};

export function registerModelControls(ctx: Context) {
  const { miniComposer: model, miniRunProjection: runs, miniModels: catalog } = ctx;
  const subscribeRun = (listener: () => void) => runs.subscribe(['history', 'run'], listener);
  const readHistory = () => runs.get().history;
  const picker = { current: null as ModelPickerHandle | null };
  model.command({
    name: 'model',
    group: 'Conversation',
    description: 'Choose a configured model',
    run() {
      if (!picker.current) throw new Error('Model picker is unavailable.');
      picker.current.open();
    },
  });
  ctx.miniSlots.register(
    'conversation.composer-primary',
    function ModelControls({ signal }) {
      const options = useSyncExternalStore(model.subscribe, () => model.draft().options);
      const history = useSyncExternalStore(subscribeRun, readHistory);
      const models = useSyncExternalStore(catalog.subscribe, catalog.get);
      const choice = previewModel(models, options, history?.model);
      const thinking = thinkingPreference(options.thinkingLevel, history?.thinkingLevel);
      const levels: ThinkingLevel[] = [
        'off',
        ...(choice?.thinkingLevels ?? []).filter((level) => level !== 'off'),
      ];
      return (
        <div className="model-controls ui-row">
          <ModelPicker
            catalog={catalog}
            choice={choice ?? null}
            select={(next) => {
              const old = model.draft().options.model;
              if (old?.provider !== next.provider || old?.id !== next.id) model.setOptions({ model: next });
            }}
            signal={signal}
            variant="quiet"
            ref={picker}
          />
          <ChoicePicker
            label="Thinking level"
            signal={signal}
            choices={
              levels.length > 1
                ? [
                    { value: null, label: 'Default' },
                    ...levels.map((value) => ({ value, label: thinkingLabels[value] })),
                  ]
                : []
            }
            value={thinking && levels.includes(thinking) ? thinking : null}
            onSelect={(thinkingLevel) => {
              const options = model.draft().options;
              if (options.thinkingLevel !== thinkingLevel) model.setOptions({ ...options, thinkingLevel });
            }}
          />
        </div>
      );
    },
    { key: 'primary' },
  );
}
