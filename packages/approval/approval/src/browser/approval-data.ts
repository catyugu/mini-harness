import type { Context } from '@mini-harness/cordis';
import { RemoteStore } from '@mini-harness/ui-runtime';
import { createApprovalMode } from './mode.ts';

export async function setupApprovalData(ctx: Context) {
  const remote = ctx['remote.approval'];
  const store = new RemoteStore(ctx.fiber.signal, async () => {
    const approvals = await remote.list({});
    const received = performance.now();
    return approvals.map(({ remainingMs, ...approval }) => ({
      ...approval,
      deadline: received + remainingMs,
    }));
  });
  await store.refresh();
  ctx.miniProjections.register('approvals', store);
  ctx.provide('miniApprovals', {
    mode: createApprovalMode(ctx, ctx.miniConfig.resolve('approval')),
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    async decide(id, choice) {
      await remote.decide({ id, choice });
    },
  });
}
