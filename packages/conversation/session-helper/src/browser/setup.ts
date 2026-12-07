import { forkConversation } from '@mini-harness/conversation/browser/execution-client';
import type { MessageActionTarget } from '@mini-harness/conversation/browser/history-api';
import { mountBranchPicker } from './branches.ts';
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
  ctx.effect(() =>
    ctx.miniSlots.register('header.actions', (signal) => mountBranchPicker(ctx, signal), { key: 'branches' }),
  );
};

function forkPoint(target: MessageActionTarget) {
  if (target.type === 'user-message') return target.message.id;
  const last = target.messages.at(-1);
  if (last?.role === 'assistant' && !last.content.some(({ type }) => type === 'toolCall')) return last.id;
}

export default {
  inject: ['miniMessages', 'miniComposer', 'miniSelection', 'miniSessions', 'miniRunProjection', 'miniSlots'],
  apply: setup,
};
