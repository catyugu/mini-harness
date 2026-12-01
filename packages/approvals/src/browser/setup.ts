import { browserRequest } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import type { Approval } from '../shared/request.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { mountApprovals } from './panel.ts';

const setup = async (ctx: Context) => {
  const store = new RemoteStore(() => browserRequest<Approval[]>(ctx, '/approvals'));
  await store.refresh();
  ctx.effect(() => ctx.miniProjections.register('approvals', store));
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
  ctx.inject(['miniConversation', 'miniSlots', 'miniPrimitives', 'miniWorkspaces'], (view) => {
    view.effect(() =>
      view.miniSlots.register('conversation.user-requests', (signal) => mountApprovals(view, store, signal)),
    );
  });
};

export default { inject: ['miniProjections'], apply: setup };
