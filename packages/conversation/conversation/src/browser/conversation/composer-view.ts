import type { Context } from 'mini-harness/cordis';
import { fromMarkup, required, scopedElements } from '@mini-harness/ui-primitives/primitives';
import { promptEditor } from './prompt-editor.ts';
import { createComposer, createSendButton } from './composer.ts';
import { isRunning } from '@mini-harness/conversation-execution/stream';

function mountComposer(ctx: Context, signal: AbortSignal) {
  const { miniRunProjection: runs, miniComposer: model } = ctx;
  const composer = fromMarkup(`<form id="composer" class="composer">
          <div id="draftMode" class="draft-mode" hidden><span></span><button type="button" aria-label="Cancel editing">Cancel</button></div>
          <div id="attachments" class="attachments" hidden></div>
          <div id="suggestions" class="suggestions" role="listbox" aria-label="Input suggestions" hidden></div>
          <div id="promptEditor"></div>
          <div class="composer-footer ui-row">
            <div class="ui-row ui-fill">
              <div id="composerPolicy"></div>
              <div id="composerTools" class="ui-fill"></div>
            </div>
            <div class="composer-secondary ui-row">
              <div id="composerPrimary" class="ui-row"></div>
              <div id="composerDelivery"></div>
              <div class="ui-row ui-fixed">
                <button id="stop" type="button" aria-label="Stop response" hidden data-icon="stop"></button>
                <div id="composerSubmit"></div>
              </div>
            </div>
          </div>
        </form>`) as HTMLFormElement;
  const { element } = scopedElements(composer);
  const editor = promptEditor(
    element('promptEditor'),
    (path) => {
      const workspaceId = ctx.miniSelection.scope()?.workspaceId;
      if (workspaceId) ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId, path }, 'sidebar');
    },
    signal,
  );
  const prompt = editor.element;
  const ui = createComposer(ctx, composer, editor, signal);
  const tools = ctx.miniPrimitives.overflowActions(
    element('composerTools'),
    'More composer controls',
    signal,
  );
  for (const [slot, outlet] of [
    ['conversation.composer-policy', 'composerPolicy'],
    ['conversation.composer-delivery', 'composerDelivery'],
    ['conversation.composer-primary', 'composerPrimary'],
    ['conversation.composer-submit', 'composerSubmit'],
  ] as const) {
    signal.addEventListener('abort', ctx.miniSlots.define(slot, element(outlet), 'single'), { once: true });
  }
  signal.addEventListener('abort', ctx.miniSlots.define('conversation.composer', tools), { once: true });
  const removeDefaultSubmit = ctx.miniSlots.register(
    'conversation.composer-submit',
    (signal) => createSendButton(ctx, signal).node,
    { key: 'send' },
  );
  signal.addEventListener('abort', removeDefaultSubmit, { once: true });
  let previousDraftScope = '';
  function render(focus = false) {
    const current = model.draft(),
      state = runs.get();
    const running = isRunning(state.run);
    const draftScope =
      ctx.miniSelection.activeConversation ?? 'workspace:' + ctx.miniSelection.selectedWorkspace;
    if (previousDraftScope !== draftScope || editor.value !== current.text) {
      previousDraftScope = draftScope;
      editor.sync(current.text, model.cursor());
      ui.resetSuggestions();
    }
    const banner = element('draftMode');
    banner.hidden = !current.revision;
    if (current.revision) {
      const missing = current.revision.missingAttachments;
      required(banner.querySelector('span')).textContent =
        current.revision.expectedLeafId !== state.history?.leafId
          ? 'Editing another branch. Return to the original branch or cancel editing.'
          : missing.length
            ? 'Editing a new branch. Reattach: ' + missing.join(', ')
            : 'Editing message · creates a new conversation branch';
    }
    element<'button'>('stop').hidden = !running;
    element<'button'>('stop').disabled = state.status === 'cancelling';
    ui.render();
    if (focus) {
      editor.focus();
      editor.select(model.cursor());
      ui.refresh(true);
    }
  }
  required(element('draftMode').querySelector('button')).onclick = model.cancelEdit;
  composer.onsubmit = (event) => {
    event.preventDefault();
    if (!ui.submitCommand()) void model.send();
  };
  prompt.addEventListener(
    'keydown',
    (event) => {
      if (
        !event.defaultPrevented &&
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.isComposing &&
        !editor.composing &&
        event.keyCode !== 229
      ) {
        event.preventDefault();
        composer.requestSubmit();
      }
    },
    { capture: true, signal },
  );
  prompt.addEventListener('draft-change', () => model.setText(editor.value, editor.start, editor.end), {
    signal,
  });
  element('stop').onclick = () =>
    void runs.cancel().catch((error) => ctx.emit('conversation/feedback', error));
  model.subscribe((focus) => {
    render(focus);
    ui.refresh(true);
  }, signal);
  runs.subscribe(['run', 'status', 'history'], () => render(), signal);
  window.addEventListener('mini-harness:focus-composer', () => editor.focus(), { signal });
  render();
  return composer;
}

export default {
  inject: ['miniComposer', 'miniRunProjection', 'miniSelection', 'miniSlots', 'miniPrimitives'],
  apply(ctx: Context) {
    ctx.effect(() =>
      ctx.miniSlots.register('conversation.composer-view', (signal) => mountComposer(ctx, signal), {
        key: 'composer',
      }),
    );
  },
};
