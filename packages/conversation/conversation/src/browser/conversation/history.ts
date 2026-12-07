import type { Context } from 'mini-harness/cordis';
import { createMessageView } from './messages.ts';

function mountHistory(ctx: Context, signal: AbortSignal) {
  const {
    harnessBrowser: browser,
    miniRunProjection: runs,
    miniComposer: composer,
    miniMessages: extensions,
  } = ctx;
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

  extensions.subscribe(view.render, signal);
  runs.subscribe(['history', 'run', 'records'], view.render, signal);
  runs.subscribe(
    ['partial', 'partialId'],
    () => {
      if (!view.updatePartial()) view.render();
    },
    signal,
  );
  let sending = composer.draft().awaitingAcceptance;
  composer.subscribe(() => {
    const next = composer.draft().awaitingAcceptance;
    if (!sending && next) view.follow();
    sending = next;
  }, signal);
  view.render();
  return viewport;
}

export default {
  inject: ['harnessBrowser', 'miniRunProjection', 'miniComposer', 'miniMessages', 'miniSlots'],
  apply(ctx: Context) {
    ctx.effect(() =>
      ctx.miniSlots.register('conversation.history', (signal) => mountHistory(ctx, signal), {
        key: 'history',
      }),
    );
  },
};
