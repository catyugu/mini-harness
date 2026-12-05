import { toolRecordOwner } from '@mini-harness/conversation-execution/stream';
import type { RunProjection, RunProjectionState } from '../run-projection-api.ts';
import { hasContent } from './timeline.ts';
import type { Context } from 'mini-harness/cordis';
import { scopedElements, fromMarkup } from '@mini-harness/ui-primitives/primitives';
import { createRunSummary } from './run-summary.ts';
import { renderQueue } from './queue-view.ts';
import { isRunning } from '@mini-harness/conversation-execution/stream';

export function mountConversationLayout(ctx: Context, runs: RunProjection) {
  const signal = ctx.fiber.signal;
  const browser = ctx.harnessBrowser;
  const view = fromMarkup(`
    <div class="conversation">
      <section id="welcome" class="welcome">
        <img src="/logo.svg" width="52" height="52" alt="">
        <h1>What are we working on?</h1>
        <div id="workspaceWelcome"></div>
      </section>
      <div id="conversationHistory" hidden></div>
      <div id="runSummary" class="run-summary ui-content-width" aria-label="Latest run" hidden><span></span><time></time><div id="runSummaryExtensions" style="display: contents"></div></div>
      <div class="composer-wrap ui-content-width">
        <div id="composerHeader"></div>
        <div id="queuedMessages" class="queued-messages" hidden></div>
        <div id="status" class="status" role="status"></div>
        <div id="runError" class="status error" role="status"></div>
        <div id="logError" class="status error" role="status"></div>
        <div id="operationFeedback" class="status" role="status"></div>
        <div id="attachmentError" class="status error" role="status"></div>
        <div id="submissionError" class="status error" role="status"></div>
        <div id="composerOutlet"></div>
        <div id="composerFooter"></div>
      </div>
    </div>`);
  ctx.effect(() => ctx.miniSlots.register('app.body', view));
  const { element } = scopedElements(view);
  ctx.effect(() => ctx.miniSlots.define('conversation.composer-view', element('composerOutlet'), 'single'));
  ctx.effect(() => ctx.miniSlots.define('conversation.composer-footer', element('composerFooter')));
  ctx.effect(() => ctx.miniSlots.define('conversation.history', element('conversationHistory'), 'single'));
  ctx.effect(() => ctx.miniSlots.define('conversation.composer-header', element('composerHeader')));
  ctx.effect(() => ctx.miniSlots.define('workspace.welcome', element('workspaceWelcome'), 'single'));
  ctx.effect(() => ctx.miniSlots.define('conversation.run-summary', element('runSummaryExtensions')));
  const showRun = createRunSummary(element('runSummary'), (dispose) => ctx.effect(() => dispose));
  let previous: ReturnType<typeof runs.get> | undefined;
  const welcome = element('welcome');
  const history = element('conversationHistory');
  const feedback = element('operationFeedback');
  const selection = ctx.miniSelection;
  const clearFeedback = () => feedback.replaceChildren();
  selection.addEventListener(
    'feedback',
    (event) => {
      const message = (event as CustomEvent<string | Error>).detail;
      feedback.classList.toggle('error', message instanceof Error);
      feedback.textContent = message instanceof Error ? message.message : message;
      selection.signal.addEventListener('abort', clearFeedback, { once: true, signal });
    },
    { signal },
  );

  function runStatus(state: RunProjectionState) {
    if (state.status === 'loading') return 'Loading conversation…';
    if (state.status === 'cancelling') return 'Cancelling…';
    if (browser.session()?.waitingForUser) return 'Waiting for user…';
    if (state.status === 'reconnecting') return 'Reconnecting…';
    if (state.run?.state === 'queued') return 'Queued…';
    const tool = [...state.records].reverse().find(({ plugin }) => plugin === toolRecordOwner);
    if (tool) return 'Running ' + tool.title + '…';
    return isRunning(state.run) ? 'Thinking…' : '';
  }

  function render() {
    const state = runs.get();
    if (previous?.run !== state.run) showRun(state.run);
    if (previous?.queue !== state.queue)
      renderQueue(
        element('queuedMessages'),
        state.queue,
        (id) => void runs.cancelQueue(id)?.catch(browser.report),
      );
    const composer = ctx.get('miniComposer');
    const draft = composer?.draft();
    const busy = state.status === 'loading' || draft?.awaitingAcceptance;
    const showWelcome = !busy && !isRunning(state.run) && !state.history?.timeline.some(hasContent);
    welcome.hidden = !showWelcome;
    history.hidden = showWelcome;
    for (const [id, text] of [
      ['status', runStatus(state)],
      ['runError', state.loadError ?? state.connectionError ?? ''],
      ['logError', browser.session()?.logError ?? ''],
      ['attachmentError', draft?.attachmentError ?? ''],
      ['submissionError', draft?.submissionError ?? ''],
    ]) {
      const status = element(id);
      if (status.textContent !== text) status.textContent = text;
    }
    previous = state;
  }
  function renderSelection() {
    ctx.miniHeader.setTitle(browser.session()?.title ?? 'New conversation');
    render();
  }
  browser.onConversationChange(renderSelection, signal);
  runs.subscribe(
    ['history', 'run', 'queue', 'status', 'records', 'loadError', 'connectionError'],
    render,
    signal,
  );
  ctx.inject(['miniComposer'], (composer) => {
    composer.miniComposer.subscribe(render, composer.fiber.signal);
    composer.effect(() => render);
  });
  renderSelection();
}
