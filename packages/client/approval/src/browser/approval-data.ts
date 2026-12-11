import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { approvalEndpoints } from '@mini-harness/approval/endpoints';
import type { Context } from 'mini-harness/cordis';
import type { ApprovalChoice, PendingApproval } from '@mini-harness/approval/shared';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import { Check } from 'typebox/value';
import { ConfigSchema } from '@mini-harness/approval/config';
import { createApprovalMode, type ApprovalModeModel } from './mode.ts';

export interface ApprovalsSnapshot {
  readonly approvals: readonly PendingApproval[];
  /** Server epoch milliseconds when the snapshot was produced. */
  readonly time: number;
  /** Browser monotonic time when this snapshot was received. */
  readonly received: number;
}

export interface ApprovalsData {
  getSnapshot(): ApprovalsSnapshot;
  mode: ApprovalModeModel;
  subscribe(listener: () => void, signal?: AbortSignal): () => void;
  decide(id: string, choice: ApprovalChoice): Promise<void>;
  expire(id: string): void;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniApprovals: ApprovalsData;
  }
}

export async function setupApprovalData(ctx: Context) {
  const store = new RemoteStore<ApprovalsSnapshot>(ctx.fiber.signal, async () => {
    const snapshot = await remoteCall(ctx, approvalEndpoints.list, {});
    return { ...snapshot, received: performance.now() };
  });
  await store.refresh();
  ctx.miniProjections.register('approvals', store);
  const decided = new Set<string>();
  const expired = new Set<string>();
  const changes = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  let snapshot: ApprovalsSnapshot = { approvals: [], time: 0, received: performance.now() };
  const publish = () => {
    const source = store.getSnapshot();
    snapshot = {
      approvals: source.approvals.filter(({ id }) => !decided.has(id) && !expired.has(id)),
      time: source.time,
      received: source.received,
    };
    changes.notify();
  };
  const reconcile = () => {
    const remaining = new Set(store.getSnapshot().approvals.map(({ id }) => id));
    for (const id of decided) if (!remaining.has(id)) decided.delete(id);
    for (const id of expired) if (!remaining.has(id)) expired.delete(id);
    publish();
  };
  ctx.effect(() => store.subscribe(reconcile));
  publish();
  const defaults = ctx.miniConfig.resolve('approval');
  const mode = createApprovalMode(ctx, () => {
    const config = defaults.getSnapshot()?.config;
    if (!Check(ConfigSchema, config)) throw new Error('Approval configuration is unavailable');
    return config.defaultMode;
  });
  ctx.effect(() => defaults.subscribe(mode.refreshDraft));
  ctx.provide('miniApprovals', {
    mode,
    getSnapshot: () => snapshot,
    subscribe: changes.subscribe,
    async decide(id, choice) {
      if (decided.has(id)) return;
      decided.add(id);
      publish();
      try {
        await remoteCall(ctx, approvalEndpoints.decide, { id, choice });
      } catch (error) {
        decided.delete(id);
        publish();
        throw error;
      }
    },
    expire(id) {
      if (expired.has(id)) return;
      expired.add(id);
      publish();
    },
  });
}
