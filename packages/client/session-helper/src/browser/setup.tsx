import type {
  MessageFooterContext,
  MessageFooterTarget,
} from '@mini-harness/client-conversation/browser/history-api';
import { ActionButton } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { en, zh } from './locale.ts';

const setup = (ctx: Context) => {
  ctx.locale.register('sessionHelper', { en, zh });
  const slots = ctx.miniSlots;
  slots.register(
    'conversation.message-footer',
    slots.bind(
      (owner: MessageFooterContext) => ({
        run: () => navigator.clipboard.writeText(owner.target.rawText),
      }),
      ({ target, signal, run, t, formatError }) =>
        target.rawText ? (
          <ActionButton
            id="session-helper:copy"
            label={t('copyMessage')}
            successLabel={t('copied')}
            icon="copy"
            signal={signal}
            failureLabel={formatError}
            run={run}
          />
        ) : null,
      'sessionHelper',
    ),
    { key: 'session-helper:copy', order: 10 },
  );
  slots.register(
    'conversation.message-footer',
    slots.bind(
      (owner: MessageFooterContext, viewSignal) => ({
        async run() {
          if (owner.target.type !== 'user-message') return;
          await ctx.miniComposer.beginEdit(
            { sessionId: owner.sessionId, message: owner.target.message, expectedLeafId: owner.leafId },
            viewSignal,
          );
        },
      }),
      ({ target, signal, run, t, formatError }) =>
        target.type === 'user-message' ? (
          <ActionButton
            id="session-helper:edit"
            label={t('editMessage')}
            icon="edit"
            signal={signal}
            failureLabel={formatError}
            run={run}
          />
        ) : null,
      'sessionHelper',
    ),
    { key: 'session-helper:edit', order: 20 },
  );
  slots.register(
    'conversation.message-footer',
    slots.bind(
      (owner: MessageFooterContext, viewSignal) => ({
        available: forkPoint(owner.target) !== undefined,
        async run() {
          const source = forkPoint(owner.target);
          if (!source) return;
          const visit = ctx.miniSessions.current.signal;
          const operation = new AbortController();
          const signal = AbortSignal.any([viewSignal, ctx.fiber.signal, operation.signal]);
          try {
            const fork = await ctx.miniSessions.acquire(owner.sessionId, signal).fork(source);
            await ctx.miniSessions.refresh(fork.id);
            if (!visit.aborted && !signal.aborted) ctx.miniSelection.selectConversation(fork.id);
          } finally {
            operation.abort();
          }
        },
      }),
      ({ available, signal, run, t, formatError }) =>
        available ? (
          <ActionButton
            id="session-helper:fork"
            label={t('forkHere')}
            icon="git-branch"
            signal={signal}
            failureLabel={formatError}
            run={run}
          />
        ) : null,
      'sessionHelper',
    ),
    { key: 'session-helper:fork', order: 30 },
  );
};

function forkPoint(target: MessageFooterTarget) {
  if (target.type !== 'assistant-turn') return;
  const last = target.messages.reduce((_, message) => message);
  if (!last.content.some(({ type }) => type === 'toolCall')) return last.id;
}

export default {
  inject: ['miniSlots', 'locale', 'miniComposer', 'miniSelection', 'miniSessions'],
  apply: setup,
};
