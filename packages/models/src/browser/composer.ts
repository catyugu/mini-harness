import type { Context } from 'mini-harness/cordis';
import type { ModelChoice, ThinkingLevel } from '@mini-harness/llm/vocabulary';
import { fromMarkup } from '@mini-harness/ui-primitives/primitives';
import { createThinkingPicker } from './thinking-picker.ts';

type Choices = { model?: ModelChoice; thinkingLevel?: ThinkingLevel | null };

export function modelSelections(ctx: Context) {
  const composer = ctx.miniComposer;
  const choices = new WeakMap<object, Choices>();
  ctx.on('composer/prepare-input', (input, id) => {
    const choice = choices.get(id);
    if (choice?.model) input.model = choice.model;
    if (choice?.thinkingLevel !== undefined) input.thinkingLevel = choice.thinkingLevel;
  });
  ctx.on('composer/restore-input', (input, id) => {
    const old = choices.get(id);
    choices.set(id, {
      model:
        old?.model ??
        (input.model?.id === undefined ? undefined : { provider: input.model.provider, id: input.model.id }),
      thinkingLevel: old?.thinkingLevel !== undefined ? old.thinkingLevel : input.thinkingLevel,
    });
  });
  const id = () => composer.draft().id;
  return {
    current: () => choices.get(id()),
    choose(model?: ModelChoice) {
      const old = choices.get(id())?.model;
      if (old?.provider === model?.provider && old?.id === model?.id) return;
      choices.set(id(), { model });
      composer.draftOptionsChanged();
    },
    think(thinkingLevel: ThinkingLevel | null) {
      const old = choices.get(id());
      if (old?.thinkingLevel === thinkingLevel) return;
      choices.set(id(), { ...old, thinkingLevel });
      composer.draftOptionsChanged();
    },
  };
}

export function mountModelControls(
  ctx: Context,
  signal: AbortSignal,
  selections: ReturnType<typeof modelSelections>,
) {
  const { miniComposer: model, miniRunProjection: runs } = ctx;
  const root = fromMarkup(`<div class="model-controls ui-row">
            <button id="thinkingLevel" class="ui-button ui-fixed model-select" data-variant="quiet" type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="thinkingResults" hidden>Default</button>
            <div id="thinkingPicker" class="ui-popover model-picker thinking-picker" popover="auto"><div id="thinkingResults" role="listbox" aria-label="Thinking levels"></div></div>
  </div>`);
  const modelPicker = ctx.miniModels.createPicker(selections.choose, signal, { variant: 'quiet' });
  root.prepend(modelPicker.node);
  const thinkingPicker = createThinkingPicker(root, selections.think, signal);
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
    const current = selections.current(),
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
