import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { approvalEndpoints } from '@mini-harness/approval/endpoints';
import type { Context } from 'mini-harness/cordis';
import type { ApprovalChoice, PendingApproval } from '@mini-harness/approval/shared';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { Check } from 'typebox/value';
import { ConfigSchema } from '@mini-harness/approval/config';
import { createApprovalMode, type ApprovalModeModel } from './mode.ts';

export interface ApprovalsData {
  getSnapshot(): readonly PendingApproval[];
  mode: ApprovalModeModel;
  subscribe(listener: () => void, signal?: AbortSignal): () => void;
  decide(id: string, choice: ApprovalChoice): Promise<void>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniApprovals: ApprovalsData;
  }
}

export async function setupApprovalData(ctx: Context) {
  const store = new RemoteStore(ctx.fiber.signal, () => remoteCall(ctx, approvalEndpoints.list, {}));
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
