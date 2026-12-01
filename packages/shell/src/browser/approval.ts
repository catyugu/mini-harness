import { browserRequest } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import type { ShellApproval } from '../shared/approval.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { mountApprovals } from './approval-panel.ts';

export const registerApprovals = async (ctx: Context) => {
  const store = new RemoteStore(() => browserRequest<ShellApproval[]>(ctx, '/shell/approvals'));
  await store.refresh();
  ctx.effect(() => ctx.miniProjections.register('shell-approvals', store));
  ctx.inject(['harnessBrowser'], (view) => {
    view.effect(() =>
      view.harnessBrowser.registerStatus({
        read: (id) =>
          store.get().some(({ sessionId }) => sessionId === id)
            ? { label: 'Approval', title: 'Awaiting approval', tone: 'warning' }
            : undefined,
        subscribe: store.subscribe,
      }),
    );
  });
  ctx.inject(['miniConversation', 'miniSlots', 'miniPrimitives'], (view) => {
    view.effect(() =>
      view.miniSlots.register('conversation.user-requests', (signal) => mountApprovals(view, store, signal)),
    );
  });
};
