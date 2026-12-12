import { useState } from 'react';
import type {
  MessageFooterContext,
  MessageFooterTarget,
} from '@mini-harness/client-conversation/browser/history-api';
import { Button, Tooltip, useClipboardCopy } from '@mini-harness/ui-primitives';
import type { Context } from '@catyugu/mini-harness/cordis';
import { en, zh } from './locale.ts';

function setup(ctx: Context) {
  ctx.locale.register('sessionHelper', { en, zh });
  const slots = ctx.miniSlots;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  slots.inject('conversation.message-footer', () =>
    slots.register(
      { name: 'conversation.message-footer', id: 'session-helper:copy', order: 10, locale: 'sessionHelper' },
      function CopyMessage({ target, t }) {
        const { status, onCopy } = useClipboardCopy(target.rawText);
        if (!target.rawText) return null;
        let label = t('copyMessage');
        if (status === 'copied') label = t('copied');
        else if (status === 'error') label = t('copyUnavailable');
        return (
          <Tooltip label={label} side="bottom" disabled={status === 'pending' || status === 'copied'}>
            <Button
              size="sm"
              data-message-action="session-helper:copy"
              label={label}
              title=""
              icon={status === 'copied' ? 'check' : 'copy'}
              disabled={status === 'pending' || status === 'copied'}
              onClick={onCopy}
            />
          </Tooltip>
        );
      },
    ),
  );
  slots.inject('conversation.message-footer', () =>
    slots.register(
      {
        name: 'conversation.message-footer',
        id: 'session-helper:edit',
        order: 20,
        locale: 'sessionHelper',
        inject: () => ({
          report,
          async run(owner: MessageFooterContext) {
            if (owner.target.type !== 'user-message') return;
            await ctx.miniComposer.beginEdit(
              { sessionId: owner.sessionId, message: owner.target.message, expectedLeafId: owner.leafId },
              owner.signal,
            );
          },
        }),
      },
      function EditMessage({ target, sessionId, leafId, signal, run, report, t }) {
        const [pending, setPending] = useState(false);
        if (target.type !== 'user-message') return null;
        return (
          <Tooltip label={t('editMessage')} side="bottom" disabled={pending}>
            <Button
              size="sm"
              data-message-action="session-helper:edit"
              label={t('editMessage')}
              title=""
              icon="edit"
              disabled={pending}
              onClick={async () => {
                setPending(true);
                try {
                  await run({ target, sessionId, leafId, signal });
                } catch (error) {
                  if (!signal.aborted) report(error);
                } finally {
                  if (!signal.aborted) setPending(false);
                }
              }}
            />
          </Tooltip>
        );
      },
    ),
  );
  slots.inject('conversation.message-footer', () =>
    slots.register(
      {
        name: 'conversation.message-footer',
        id: 'session-helper:fork',
        order: 30,
        locale: 'sessionHelper',
        inject: () => ({
          report,
          async run(owner: MessageFooterContext) {
            const source = forkPoint(owner.target);
            if (!source) return;
            const visit = ctx.miniSessions.current.signal;
            const fork = await ctx.miniSessions.acquire(owner.sessionId, owner.signal).fork(source);
            await ctx.miniSessions.refresh(fork.id);
            if (!visit.aborted && !owner.signal.aborted) ctx.miniSelection.selectConversation(fork.id);
          },
        }),
      },
      function ForkMessage({ target, sessionId, leafId, signal, run, report, t }) {
        const [pending, setPending] = useState(false);
        if (forkPoint(target) === undefined) return null;
        return (
          <Tooltip label={t('forkHere')} side="bottom" disabled={pending}>
            <Button
              size="sm"
              data-message-action="session-helper:fork"
              label={t('forkHere')}
              title=""
              icon="git-branch"
              disabled={pending}
              onClick={async () => {
                setPending(true);
                try {
                  await run({ target, sessionId, leafId, signal });
                } catch (error) {
                  if (!signal.aborted) report(error);
                } finally {
                  if (!signal.aborted) setPending(false);
                }
              }}
            />
          </Tooltip>
        );
      },
    ),
  );
}

function forkPoint(target: MessageFooterTarget) {
  if (target.type !== 'assistant-turn') return;
  const last = target.messages.reduce((_, message) => message);
  if (!last.content.some(({ type }) => type === 'toolCall')) return last.id;
}

export default {
  inject: ['miniSlots', 'locale', 'miniComposer', 'miniSelection', 'miniSessions'],
  apply: setup,
};
