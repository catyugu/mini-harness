import type { Context } from 'mini-harness/cordis';
import type { ModelOptions, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import { choicePicker } from '@mini-harness/ui-primitives/primitives';
import { modelCandidates, thinkingPreference } from '../shared/selection.ts';

const thinkingLabels: Record<ThinkingLevel, string> = {
  off: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
};

export function previewModel(ctx: Context, options: ModelOptions, mode: string | undefined) {
  const { history } = ctx.miniRunProjection.get();
  const { models, recent } = ctx.miniModels.get();
  const choices = modelCandidates(
    options.model,
    history?.model,
    recent ?? undefined,
    Boolean(ctx.harnessBrowser.session()?.parentId) || mode === 'steer',
  );
  for (const choice of choices) {
    const model = models.find(
      (model) =>
        model.configured &&
        model.provider === choice.provider &&
        (choice.id === undefined || model.id === choice.id),
    );
    if (model) return model;
  }
}

export function mountModelControls(ctx: Context, signal: AbortSignal) {
  const { miniComposer: model, miniRunProjection: runs } = ctx;
  const root = document.createElement('div');
  root.className = 'model-controls ui-row';
  const modelPicker = ctx.miniModels.createPicker(
    (choice) => {
      const old = model.draft().options.model;
      if (old?.provider !== choice?.provider || old?.id !== choice?.id)
        model.setOptions(choice ? { model: choice } : {});
    },
    signal,
    { variant: 'quiet' },
  );
  const thinkingPicker = choicePicker<ThinkingLevel | null>(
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
  let previousThinking: ThinkingLevel | undefined;
  function render() {
    const options = model.draft().options;
    const selected = previewModel(ctx, options, ctx.bail('composer/delivery'));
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
            { value: null, label: 'Default' },
            ...levels.map((value) => ({ value, label: thinkingLabels[value] })),
          ]
        : [],
      thinking && levels.includes(thinking) ? thinking : null,
    );
  }
  const stop = ctx.on('composer/delivery-changed', render);
  signal.addEventListener('abort', stop, { once: true });
  model.subscribe(render, signal);
  runs.subscribe(['history', 'run'], render, signal);
  ctx.miniModels.subscribe(render, signal);
  render();
  return root;
}
