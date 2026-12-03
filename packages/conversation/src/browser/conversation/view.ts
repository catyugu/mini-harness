import { hasContent } from './timeline.ts';
import type { Context } from 'mini-harness/cordis';
import { scopedElements, fromMarkup } from '@mini-harness/ui-primitives/primitives';
import { createRunSummary } from './run-summary.ts';
import { renderQueue } from './queue-view.ts';
import { isRunning } from '@mini-harness/runs/run-state';

export function mountConversationLayout(
  ctx: Context,
  runs: ReturnType<typeof import('./run-projection.ts').createRunProjection>,
  feedback: { get(): string | Error; subscribe(listener: () => void, signal: AbortSignal): void },
) {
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
      <div id="runSummary" class="run-summary ui-content-width" aria-label="Latest run" hidden><span></span><time></time><details id="changedFiles" hidden><summary></summary><ul></ul></details></div>
      <div class="composer-wrap ui-content-width">
        <div id="approvalRequests" class="approval-requests"></div>
        <div id="queuedMessages" class="queued-messages" hidden></div>
        <div id="status" class="status" role="status"></div>
        <div id="composerOutlet"></div>
        <div id="composerFooter"></div>
      </div>
    </div>`);
  ctx.effect(() => ctx.miniSlots.register('conversation.body', view));
  const { element } = scopedElements(view);
  ctx.effect(() => ctx.miniSlots.define('conversation.composer-view', element('composerOutlet'), 'single'));
  ctx.effect(() => ctx.miniSlots.define('conversation.composer-footer', element('composerFooter')));
  ctx.effect(() => ctx.miniSlots.define('conversation.history', element('conversationHistory'), 'single'));
  ctx.effect(() => ctx.miniSlots.define('conversation.approvals', element('approvalRequests')));
  ctx.effect(() => ctx.miniSlots.define('workspace.welcome', element('workspaceWelcome'), 'single'));
  const showRun = createRunSummary(element('runSummary'), (dispose) => ctx.effect(() => dispose));
  let previous: ReturnType<typeof runs.get> | undefined;
  const welcome = element('welcome');
  const history = element('conversationHistory');
  function render() {
    const state = runs.get();
    if (previous?.run !== state.run || !previous) showRun(state.run);
    if (previous?.queue !== state.queue)
      renderQueue(
        element('queuedMessages'),
        state.queue,
        (id) => void runs.cancelQueue(id)?.catch(browser.report),
      );
    const busy = state.status === 'loading' || ctx.get('miniComposer')?.sending();
    const showWelcome = !busy && !isRunning(state.run) && !state.history?.timeline.some(hasContent);
    welcome.hidden = !showWelcome;
    history.hidden = showWelcome;
    previous = state;
  }
  function renderTitle() {
    ctx.miniHeader.setTitle(browser.session()?.title ?? 'New conversation');
  }
  function renderStatus() {
    const message = feedback.get();
    element('status').textContent = message instanceof Error ? message.message : message;
    element('status').classList.toggle('error', message instanceof Error);
  }
  browser.onConversationChange(renderTitle, signal);
  runs.subscribe(['history', 'run', 'queue', 'status'], render, signal);
  feedback.subscribe(renderStatus, signal);
  ctx.inject(['miniComposer'], (composer) => {
    composer.miniComposer.subscribe(render, composer.fiber.signal);
    composer.effect(() => render);
  });
  renderTitle();
  renderStatus();
  render();
}
