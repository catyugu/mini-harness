import type { Context } from 'mini-harness/cordis';
import type { MessageContributions } from '../history-api.ts';
import { createMessageView } from './messages.ts';

export function mountHistory(ctx: Context, extensions: MessageContributions, signal: AbortSignal) {
  const { harnessBrowser: browser, miniRunProjection: runs, miniComposer: composer } = ctx;
  const viewport = document.createElement('section');
  viewport.id = 'messages';
  viewport.className = 'messages';
  viewport.setAttribute('aria-label', 'Messages');
  const messages = document.createElement('div');
  messages.className = 'message-list ui-content-width';
  viewport.append(messages);
  const view = createMessageView(
    ctx,
    signal,
    viewport,
    messages,
    extensions,
    () => {
      const session = browser.session();
      const { history } = runs.get();
      return {
        workspaceId: session?.workspaceId ?? undefined,
        sessionId: session?.id,
        leafId: history?.leafId,
      };
    },
    () => void composer.retry(),
  );

  function render() {
    const { history, run, partial, tools, records } = runs.get();
    if (history) view.history(history.timeline, run, partial, tools, records);
    else view.reset();
  }
  extensions.subscribe(view.refreshActions, signal);
  extensions.subscribeToTools(view.refreshTools, signal);
  extensions.subscribeToFooters(render, signal);
  extensions.subscribeToRecords(render, signal);
  runs.subscribe(['history', 'run', 'tools', 'records'], render, signal);
  runs.subscribe(
    ['partial'],
    () => {
      const { partial } = runs.get();
      if (!view.partial(partial)) render();
    },
    signal,
  );
  let sending = composer.draft().awaitingAcceptance;
  composer.subscribe(() => {
    const next = composer.draft().awaitingAcceptance;
    if (!sending && next) view.follow();
    sending = next;
  }, signal);
  render();
  return viewport;
}
