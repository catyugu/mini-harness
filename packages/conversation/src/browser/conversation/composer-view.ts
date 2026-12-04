import type { Context } from 'mini-harness/cordis';
import { fromMarkup, required, scopedElements } from '@mini-harness/ui-primitives/primitives';
import { promptEditor } from './prompt-editor.ts';
import { createComposer } from './composer.ts';
import { isRunning } from '@mini-harness/runs/run-state';

function mountComposer(ctx: Context, signal: AbortSignal) {
  const { harnessBrowser: browser, miniRunProjection: runs, miniComposer: model } = ctx;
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
                <button id="send" type="submit" aria-label="Send" data-icon="send"></button>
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
  const removePolicy = ctx.miniSlots.define(
    'conversation.composer-policy',
    element('composerPolicy'),
    'single',
  );
  signal.addEventListener('abort', removePolicy, { once: true });
  const removeDelivery = ctx.miniSlots.define(
    'conversation.composer-delivery',
    element('composerDelivery'),
    'single',
  );
  signal.addEventListener('abort', removeDelivery, { once: true });
  const removeActions = ctx.miniSlots.define('conversation.composer', tools);
  signal.addEventListener('abort', removeActions, { once: true });
  const removePrimary = ctx.miniSlots.define(
    'conversation.composer-primary',
    element('composerPrimary'),
    'single',
  );
  signal.addEventListener('abort', removePrimary, { once: true });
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
    banner.hidden = !current.editTitle;
    required(banner.querySelector('span')).textContent = current.editTitle ?? '';
    const sendButton = element<'button'>('send');
    const label = ctx.get('miniSendingMode')?.label() ?? 'Send';
    sendButton.setAttribute('aria-label', label);
    sendButton.title = label;
    element<'button'>('stop').hidden = !running;
    element<'button'>('stop').disabled = state.status === 'cancelling';
    ui.render(state.status === 'loading' || model.sending());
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
  element('stop').onclick = () => void runs.cancel().catch(browser.report);
  model.subscribe((focus) => {
    render(focus);
    ui.refresh(true);
  }, signal);
  runs.subscribe(['run', 'status'], () => render(), signal);
  const delivery = ctx.inject(['miniSendingMode'], (mode) => {
    if (signal.aborted) return;
    mode.miniSendingMode.subscribe(() => render(), AbortSignal.any([signal, mode.fiber.signal]));
    render();
    mode.effect(() => () => {
      if (!signal.aborted) render();
    });
  });
  signal.addEventListener('abort', () => void delivery.dispose(), { once: true });
  ctx.miniSelection.addEventListener('focus-composer', () => editor.focus(), { signal });
  render();
  return composer;
}

export default {
  inject: [
    'harnessBrowser',
    'miniRunProjection',
    'miniComposer',
    'miniSlots',
    'miniPrimitives',
    'miniSelection',
  ],
  apply(ctx: Context) {
    ctx.effect(() =>
      ctx.miniSlots.register('conversation.composer-view', (signal) => mountComposer(ctx, signal), {
        key: 'composer',
      }),
    );
  },
};
