import { onView } from '@mini-harness/ui-runtime/view-events';
import type { Context } from 'mini-harness/cordis';
import type { ThinkingLevel, ThinkingPreference } from '@mini-harness/llm/vocabulary';
import { choicePicker } from '@mini-harness/ui-components';
import { thinkingPreference } from '../shared/selection.ts';

import { createModelPicker } from './model-picker.ts';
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

function mountModelControls(ctx: Context, signal: AbortSignal) {
  const { miniComposer: model, miniRunProjection: runs } = ctx;
  const root = document.createElement('div');
  root.className = 'model-controls ui-row';
  const modelPicker = createModelPicker(
    ctx.miniModels,
    (choice) => {
      const old = model.draft().options.model;
      if (old?.provider !== choice?.provider || old?.id !== choice?.id)
        model.setOptions(choice ? { model: choice } : {});
    },
    signal,
    { variant: 'quiet' },
  );
  const thinkingPicker = choicePicker<ThinkingPreference>(
    'Thinking level',
    (thinkingLevel) => {
      const options = model.draft().options;
      if (options.thinkingLevel !== thinkingLevel) model.setOptions({ ...options, thinkingLevel });
    },
    signal,
  );
  root.append(modelPicker.node, thinkingPicker.node);
  const removeCommand = model.command({
    name: 'model',
    group: 'Conversation',
    description: 'Choose a configured model',
    run: modelPicker.open,
  });
  signal.addEventListener('abort', removeCommand, { once: true });
  let previousModel: ReturnType<typeof previewModel>;
  let previousThinking: ThinkingPreference | undefined;
  function render() {
    const options = model.draft().options;
    const selected = previewModel(ctx, options);
    const thinking = thinkingPreference(options.thinkingLevel, runs.get().history?.thinkingLevel);
    if (previousModel === selected && previousThinking === thinking) return;
    previousModel = selected;
    previousThinking = thinking;
    modelPicker.update(selected ?? null);
    const advertised = selected?.thinkingLevels ?? [];
    const levels: ThinkingLevel[] = ['off', ...advertised.filter((level) => level !== 'off')];
    thinkingPicker.update(
      levels.length > 1
        ? [
            { value: 'default', label: 'Default' },
            ...levels.map((value) => ({ value, label: thinkingLabels[value] })),
          ]
        : [],
      thinking !== 'default' && levels.includes(thinking) ? thinking : 'default',
    );
  }
  onView(ctx, signal, 'composer/changed', () => render());
  runs.subscribe(['history', 'run'], render, signal);
  ctx.miniModels.subscribe(render, signal);
  render();
  return root;
}

export function registerModelControls(ctx: Context) {
  ctx.miniSlots.register('conversation.composer-primary', (signal) => mountModelControls(ctx, signal), {
    key: 'primary',
  });
}
