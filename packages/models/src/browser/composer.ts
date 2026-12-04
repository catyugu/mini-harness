import type { Context } from 'mini-harness/cordis';
import type { ThinkingLevel } from '@mini-harness/llm/vocabulary';
import { fromMarkup } from '@mini-harness/ui-primitives/primitives';
import { createThinkingPicker } from './thinking-picker.ts';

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
  let previousCatalog: ReturnType<typeof ctx.miniModels.get> | undefined;
  let previousModel: ReturnType<typeof ctx.miniModels.get>['recent'] | undefined,
    previousThinking: ThinkingLevel | null | undefined;
  function render() {
    const current = model.draft().options,
      { history } = runs.get();
    const sending = runs.running() || model.sending();
    const catalog = ctx.miniModels.get();
    const choice = current?.model ?? (sending ? history?.model : undefined) ?? catalog.recent;
    const same = choice && choice.provider === history?.model?.provider && choice.id === history.model.id;
    const thinking =
      current?.thinkingLevel === undefined
        ? same
          ? history?.thinkingLevel
          : undefined
        : current?.thinkingLevel;
    if (
      previousCatalog !== catalog ||
      previousModel?.provider !== choice?.provider ||
      previousModel?.id !== choice?.id ||
      previousThinking !== thinking
    ) {
      previousCatalog = catalog;
      previousModel = choice;
      previousThinking = thinking;
      const selected = modelPicker.update(choice);
      const advertised = selected?.thinkingLevels ?? [];
      const levels: ThinkingLevel[] = advertised.length
        ? ['off', ...advertised.filter((level) => level !== 'off')]
        : [];
      thinkingPicker.update(levels, thinking);
    }
  }
  model.subscribe(render, signal);
  runs.subscribe(['history', 'run'], render, signal);
  ctx.miniModels.subscribe(render, signal);
  render();
  return root;
}
