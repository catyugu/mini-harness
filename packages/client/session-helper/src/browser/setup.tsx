import type {
  MessageFooterContext,
  MessageFooterTarget,
} from '@mini-harness/client-conversation/browser/history-api';
import { ActionButton } from '@mini-harness/ui-components';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { Context } from 'mini-harness/cordis';
import { en, zh } from './locale.ts';

const setup = (ctx: Context) => {
  ctx.locale.register('sessionHelper', { en, zh });
  const slots = ctx.miniSlots;
  const Copy = slots.bind(
    (owner: Observable<MessageFooterContext>) => ({
      run: () => navigator.clipboard.writeText(owner.getSnapshot().target.rawText),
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
  );
  for (const name of ['conversation.chat.user-actions', 'conversation.chat.assistant-actions'] as const)
    slots.register(name, Copy, { id: 'session-helper:copy', order: 10 });
  const Edit = slots.bind(
    (owner: Observable<MessageFooterContext>, viewSignal) => {
      const composer = ctx.miniComposer.forScope(owner.getSnapshot().scope, viewSignal);
      return {
        async run() {
          const { sessionId, target, leafId } = owner.getSnapshot();
          if (target.type !== 'user-message') return;
          await composer.beginEdit(
            { sessionId, message: target.message, expectedLeafId: leafId },
            viewSignal,
          );
        },
      };
    },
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
  );
  slots.register('conversation.chat.user-actions', Edit, { id: 'session-helper:edit', order: 20 });
  const Fork = slots.bind(
    (owner: Observable<MessageFooterContext>, viewSignal) => ({
      async run() {
        const { target, sessionId } = owner.getSnapshot();
        const source = forkPoint(target);
        if (!source) return;
        const fork = await ctx.miniSessions.acquire(sessionId, viewSignal).fork(source);
        await ctx.miniSessions.refresh(fork.id);
        if (!viewSignal.aborted) ctx.miniSelection.selectConversation(fork.id);
      },
    }),
    ({ target, signal, run, t, formatError }) =>
      forkPoint(target) ? (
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
  );
  slots.register('conversation.chat.assistant-actions', Fork, { id: 'session-helper:fork', order: 30 });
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
