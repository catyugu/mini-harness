import { remoteCall } from '@mini-harness/transport/client';
import { approvalEndpoints } from '@mini-harness/approval/endpoints';
import type { Context } from '@catyugu/mini-harness/cordis';
import { RemoteStore } from '@mini-harness/ui-runtime';
import { Check } from 'typebox/value';
import { ConfigSchema } from '@mini-harness/approval';
import { createApprovalMode } from './mode.ts';

export async function setupApprovalData(ctx: Context) {
  const store = new RemoteStore(ctx.fiber.signal, async () => {
    const approvals = await remoteCall(ctx, approvalEndpoints.list, {});
    const received = performance.now();
    return approvals.map(({ remainingMs, ...approval }) => ({
      ...approval,
      deadline: received + remainingMs,
    }));
  });
  await store.refresh();
  ctx.miniProjections.register('approvals', store);
  const defaults = ctx.miniConfig.resolve('approval');
  const mode = createApprovalMode(ctx, () => {
    const config = defaults.getSnapshot()?.config;
    if (!Check(ConfigSchema, config)) throw new Error('Approval configuration is unavailable');
    return config.defaultMode;
  });
  ctx.effect(() => defaults.subscribe(mode.refreshDraft));
  ctx.provide('miniApprovals', {
    mode,
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    async decide(id, choice) {
      await remoteCall(ctx, approvalEndpoints.decide, { id, choice });
    },
  });
}
