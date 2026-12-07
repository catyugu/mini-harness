import { forkConversation } from '@mini-harness/conversation/browser/execution-client';
import type { Context } from 'mini-harness/cordis';

const setup = (ctx: Context) => {
  ctx.effect(() =>
    ctx.miniMessages.registerAction({
      id: 'session-helper:copy',
      label: 'Copy message',
      successLabel: 'Copied',
      icon: 'copy',
      order: 10,
      visible: ({ target }) => Boolean(target.rawText),
      async run({ target }) {
        await navigator.clipboard.writeText(target.rawText);
      },
    }),
  );
  ctx.effect(() =>
    ctx.miniMessages.registerAction({
      id: 'session-helper:edit',
      label: 'Edit message',
      icon: 'edit',
      order: 20,
      visible: ({ target, leafId }) => target.type === 'user-message' && leafId !== undefined,
      async run({ target, sessionId, leafId, signal }) {
        if (target.type !== 'user-message' || leafId === undefined) return;
        return ctx.miniComposer.beginEdit(
          { sessionId, message: target.message, text: target.rawText, expectedLeafId: leafId },
          signal,
        );
      },
    }),
  );
  ctx.effect(() =>
    ctx.miniMessages.registerAction({
      id: 'session-helper:fork',
      label: 'Fork conversation here',
      icon: 'copy',
      order: 30,
      visible: ({ target }) => target.type === 'assistant-turn',
      async run({ sessionId, target }) {
        if (target.type !== 'assistant-turn') return;
        const visit = ctx.miniSelection.signal;
        const fork = await forkConversation(sessionId, target.messages.at(-1)!.id);
        await ctx.miniSessions.refresh(fork.id);
        if (!visit.aborted && !ctx.fiber.signal.aborted) ctx.miniSelection.selectConversation(fork.id);
      },
    }),
  );
};

export default {
  inject: ['miniMessages', 'miniComposer', 'miniSelection', 'miniSessions'],
  apply: setup,
};
