import type { Context } from 'mini-harness/cordis';
import type { ModelOptions, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import { fromMarkup } from '@mini-harness/ui-primitives/primitives';
import { createThinkingPicker } from './thinking-picker.ts';

import { modelCandidates, thinkingPreference } from '../shared/selection.ts';

export function draftModel(ctx: Context, options: ModelOptions, mode: string | undefined) {
  const { history } = ctx.miniRunProjection.get();
  const { models, recent } = ctx.miniModels.get();
  const choices = modelCandidates(
    options.model,
    history?.model,
    recent,
    Boolean(ctx.harnessBrowser.session()?.parentId) || mode === 'steer',
  );
  for (const choice of choices) {
    if (!choice) continue;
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
  const root = fromMarkup(`<div class="model-controls ui-row">
            <button id="thinkingLevel" class="ui-button ui-fixed model-select" data-variant="quiet" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="thinkingResults" hidden>Default</button>
            <div id="thinkingPicker" class="ui-popover model-picker thinking-picker" popover="auto"><div id="thinkingResults" role="listbox" aria-label="Thinking levels"></div></div>
  </div>`);
  const modelPicker = ctx.miniModels.createPicker(
    (choice) => {
      const old = model.draft().options.model;
      if (old?.provider !== choice?.provider || old?.id !== choice?.id)
        model.setOptions(choice ? { model: choice } : {});
    },
    signal,
    { variant: 'quiet' },
  );
  root.prepend(modelPicker.node);
  const thinkingPicker = createThinkingPicker(
    root,
    (thinkingLevel) => {
      const options = model.draft().options;
      if (options.thinkingLevel !== thinkingLevel) model.setOptions({ ...options, thinkingLevel });
    },
    signal,
  );
  const removeCommand = model.command({
    name: 'model',
    group: 'Conversation',
    description: 'Choose a configured model',
    run: modelPicker.open,
  });
  signal.addEventListener('abort', removeCommand, { once: true });
  let previousModel: ReturnType<typeof draftModel>;
  let previousThinking: ThinkingLevel | undefined;
  function render() {
    const options = model.draft().options;
    const selected = draftModel(ctx, options, ctx.bail('composer/delivery'));
    const thinking = thinkingPreference(options.thinkingLevel, runs.get().history?.thinkingLevel);
    if (previousModel === selected && previousThinking === thinking) return;
    previousModel = selected;
    previousThinking = thinking;
    modelPicker.update(selected ?? null);
    const advertised = selected?.thinkingLevels ?? [];
    thinkingPicker.update(
      advertised.length ? ['off', ...advertised.filter((level) => level !== 'off')] : [],
      thinking,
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
