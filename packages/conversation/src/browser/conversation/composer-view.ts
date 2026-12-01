import type { Context } from 'mini-harness/cordis';
import { fromMarkup, required, scopedElements } from '@mini-harness/ui-primitives/primitives';
import { messageModes, type MessageMode } from '@mini-harness/sessions/queue';
import { modeLabel } from './queue-view.ts';
import { promptEditor } from './prompt-editor.ts';
import { createComposer } from './composer.ts';
import { isRunning } from '@mini-harness/runs/run-state';

export function mountComposer(ctx: Context, signal: AbortSignal) {
  const { miniConversation: control, miniComposer: model } = ctx;
  const composer = fromMarkup(`<form id="composer" class="composer">
          <div id="attachments" class="attachments" hidden></div>
          <div id="suggestions" class="suggestions" role="listbox" aria-label="Input suggestions" hidden></div>
          <div id="draftMode" class="draft-mode" hidden><span></span><button type="button" aria-label="Cancel editing">Cancel</button></div>
          <div id="promptEditor"></div>
          <div class="composer-footer ui-row">
            <div class="ui-row ui-fill">
              <div id="composerLeading" class="composer-leading ui-row"></div>
              <div id="composerTools" class="ui-fill"></div>
            </div>
            <div class="composer-secondary ui-row">
              <div id="composerPrimary" class="ui-row"></div>
              <select id="messageMode" class="small-button" aria-label="Message sending mode" hidden></select>
              <div class="ui-row ui-fixed">
                <button id="stop" type="button" aria-label="Stop response" hidden data-icon="stop"></button>
                <button id="send" type="submit" aria-label="Send" data-icon="send"></button>
              </div>
            </div>
          </div>
        </form>`) as HTMLFormElement;
  const { element } = scopedElements(composer);
  const modeSelect = element<'select'>('messageMode');
  for (const mode of messageModes) modeSelect.add(new Option(modeLabel[mode], mode));
  modeSelect.onchange = () => control.chooseMode(modeSelect.value as MessageMode);
  const editor = promptEditor(
    element('promptEditor'),
    (path) => {
      const workspaceId = ctx.miniSelection.scope()?.workspaceId;
      if (workspaceId) ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId, path }, 'sidebar');
    },
    signal,
  );
  const prompt = editor.element;
  const ui = createComposer(ctx, composer, editor, model, control.report, signal);
  const tools = ctx.miniPrimitives.overflowActions(
    element('composerTools'),
    'More composer controls',
    signal,
  );
  const removeActions = ctx.miniSlots.define('conversation.composer', tools);
  signal.addEventListener('abort', removeActions, { once: true });
  const removePrimary = ctx.miniSlots.define(
    'conversation.composer-primary',
    element('composerPrimary'),
    'single',
  );
  signal.addEventListener('abort', removePrimary, { once: true });
  const removeLeading = ctx.miniSlots.define(
    'conversation.composer-leading',
    element('composerLeading'),
    'single',
  );
  signal.addEventListener('abort', removeLeading, { once: true });

  let previousDraftScope = '';
  function render(focus = false) {
    const current = model.draft(),
      state = control.get();
    const running = isRunning(state.run);
    const draftScope = state.session?.id ?? 'workspace:' + ctx.miniSelection.selectedWorkspace;
    if (previousDraftScope !== draftScope || editor.value !== current.text) {
      previousDraftScope = draftScope;
      editor.sync(current.text, model.cursor());
      ui.resetSuggestions();
    }
    const banner = element('draftMode');
    banner.hidden = !current.editTitle;
    required(banner.querySelector('span')).textContent = current.editTitle ?? '';
    const sendButton = element<'button'>('send');
    const sendLabel = running ? 'Send with ' + modeLabel[state.mode] : 'Send';
    sendButton.setAttribute('aria-label', sendLabel);
    sendButton.title = sendLabel;
    modeSelect.hidden = !running;
    modeSelect.value = state.mode;
    element<'button'>('stop').hidden = !running;
    element<'button'>('stop').disabled = Boolean(state.interaction.cancelling);
    ui.render(Boolean(state.interaction.operation));
    if (focus) {
      editor.focus();
      editor.select(model.cursor());
      ui.refresh(true);
    }
  }
  async function send() {
    if (control.get().interaction.operation || model.draft().awaitingAcceptance) return;
    if (!model.draft().text.trim() && !model.draft().attachments.length) return;
    if (ui.submitCommand()) return;
    if (ctx.bail('composer/before-send')) return;
    try {
      await model.send();
    } catch (error) {
      control.report(error instanceof Error ? error : new Error(String(error)));
    }
  }
  required(element('draftMode').querySelector('button')).onclick = model.cancelEdit;
  composer.onsubmit = (event) => {
    event.preventDefault();
    void send();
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
  element('stop').onclick = () => void control.cancel().catch(control.report);
  model.subscribe((focus) => {
    render(focus);
    ui.refresh(true);
  }, signal);
  control.subscribe(['session', 'run', 'interaction', 'mode'], () => render(), signal);
  ctx.miniSelection.addEventListener('focus-composer', () => editor.focus(), { signal });
  render();
  return composer;
}
