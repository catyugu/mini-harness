import { forkConversation } from '@mini-harness/conversation/browser/execution-client';
import { actionControl, type MessageFooterTarget } from '@mini-harness/conversation/browser/history-api';
import type { Context } from 'mini-harness/cordis';

const setup = (ctx: Context) => {
  ctx.miniMessages.registerFooterItem(
    actionControl({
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
  ctx.miniMessages.registerFooterItem(
    actionControl({
      id: 'session-helper:edit',
      label: 'Edit message',
      icon: 'edit',
      order: 20,
      visible: ({ target, history }) => target.type === 'user-message' && history !== undefined,
      async run({ target, sessionId, history, signal }) {
        if (target.type !== 'user-message' || history === undefined) return;
        return ctx.miniComposer.beginEdit(
          { sessionId, message: target.message, text: target.rawText, expectedLeafId: history.leafId },
          signal,
        );
      },
    }),
  );
  ctx.miniMessages.registerFooterItem(
    actionControl({
      id: 'session-helper:fork',
      label: 'Fork conversation here',
      icon: 'git-branch',
      order: 30,
      visible: ({ target }) => forkPoint(target) !== undefined,
      async run({ sessionId, target }) {
        const source = forkPoint(target);
        if (!source) return;
        const visit = ctx.miniSelection.signal;
        const fork = await forkConversation(sessionId, source);
        await ctx.miniSessions.refresh(fork.id);
        if (!visit.aborted && !ctx.fiber.signal.aborted) ctx.miniSelection.selectConversation(fork.id);
      },
    }),
  );
};

function forkPoint(target: MessageFooterTarget) {
  if (target.type !== 'assistant-turn') return;
  const last = target.messages.at(-1);
  if (last?.role === 'assistant' && !last.content.some(({ type }) => type === 'toolCall')) return last.id;
}

export default {
  inject: ['miniMessages', 'miniComposer', 'miniSelection', 'miniSessions'],
  apply: setup,
};
