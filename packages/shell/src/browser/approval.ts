import { browserRequest } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import type { ShellApproval } from '../shared/approval.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { mountApprovals } from './approval-panel.ts';
import { iconButton } from '@mini-harness/ui-primitives/primitives';

function registerClearCommands(ctx: Context) {
  const conversation = ctx.miniConversation;
  ctx.effect(() =>
    ctx.miniSlots.register('conversation.composer', (signal) => {
      const clear = iconButton('Clear approved commands', 'shield');
      const render = () => {
        clear.hidden = !conversation.get().session;
      };
      conversation.subscribe(['session'], render, signal);
      render();
      clear.onclick = async () => {
        const session = conversation.get().session;
        if (!session) return;
        clear.disabled = true;
        try {
          await browserRequest(ctx, '/sessions/' + session.id + '/shell/approved-commands', {
            method: 'DELETE',
            signal,
          });
          conversation.report('Approved Shell commands cleared.');
        } catch (error) {
          if (!signal.aborted) conversation.report(error instanceof Error ? error : new Error(String(error)));
        } finally {
          clear.disabled = false;
        }
      };
      return clear;
    }),
  );
}

export const registerApprovals = async (ctx: Context) => {
  const store = new RemoteStore(() => browserRequest<ShellApproval[]>(ctx, '/shell/approvals'));
  await store.refresh();
  ctx.effect(() => ctx.miniProjections.register('shell-approvals', store));
  ctx.inject(['miniConversation', 'miniSlots', 'miniPrimitives'], (view) => {
    view.effect(() =>
      view.miniSlots.register('conversation.composer-header', (signal) =>
        mountApprovals(view, store, signal),
      ),
    );
    registerClearCommands(view);
  });
};
