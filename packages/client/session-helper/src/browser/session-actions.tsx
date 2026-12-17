import { useState } from 'react';
import type { MessageFooterContext, MessageFooterTarget } from '@mini-harness/conversation-view/client';
import { Button, Tooltip, useClipboardCopy } from '@mini-harness/ui-primitives';
import type { Context } from '@mini-harness/cordis';
import { en, zh } from './locale.ts';

export function setup(ctx: Context) {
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
  const actions = [
    {
      id: 'session-helper:edit',
      order: 20,
      label: 'editMessage',
      icon: 'edit',
      available: (target: MessageFooterTarget) => target.type === 'user-message',
      async run(owner: MessageFooterContext) {
        if (owner.target.type !== 'user-message') return;
        await ctx.miniComposer.beginEdit(
          { sessionId: owner.sessionId, message: owner.target.message, expectedLeafId: owner.leafId },
          owner.signal,
        );
      },
    },
    {
      id: 'session-helper:fork',
      order: 30,
      label: 'forkHere',
      icon: 'git-branch',
      available: (target: MessageFooterTarget) => forkPoint(target) !== undefined,
      async run(owner: MessageFooterContext) {
        const source = forkPoint(owner.target);
        if (!source) return;
        const visit = ctx.miniSelection.current.signal;
        const fork = await ctx.miniSessions.acquire(owner.sessionId, owner.signal).fork(source);
        await ctx.miniSessions.refresh(fork.id);
        if (!visit.aborted && !owner.signal.aborted) ctx.miniSelection.selectConversation(fork.id);
      },
    },
  ] as const;
  for (const { id, order, label, icon, available, run } of actions) {
    slots.inject('conversation.message-footer', () =>
      slots.register(
        {
          name: 'conversation.message-footer',
          id,
          order,
          locale: 'sessionHelper',
          inject: () => ({ report, run, available }),
        },
        function MessageAction({ target, scopeId: sessionId, leafId, signal, run, available, report, t }) {
          const [pending, setPending] = useState(false);
          if (!available(target)) return null;
          return (
            <Tooltip label={t(label)} side="bottom" disabled={pending}>
              <Button
                size="sm"
                data-message-action={id}
                label={t(label)}
                title=""
                icon={icon}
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
}

function forkPoint(target: MessageFooterTarget) {
  if (target.type !== 'assistant-turn') return;
  const last = target.messages.reduce((_, message) => message);
  if (!last.content.some(({ type }) => type === 'toolCall')) return last.id;
}
