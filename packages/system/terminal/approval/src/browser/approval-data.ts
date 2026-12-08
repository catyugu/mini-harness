import { browserRequest, payload } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import type { ApprovalChoice, ApprovalConfig, ApprovalMode, PendingApproval } from '../shared/approval.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import {
  conversationMode,
  type ConversationMode,
} from '@mini-harness/conversation/browser/conversation-mode';

export interface ApprovalsData {
  get(): readonly PendingApproval[];
  mode: ConversationMode<ApprovalMode>;
  subscribe(listener: () => void, signal: AbortSignal): void;
  decide(id: string, choice: ApprovalChoice): Promise<void>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniApprovals: ApprovalsData;
  }
}

export async function setupApprovalData(ctx: Context) {
  const store = new RemoteStore(() => browserRequest<PendingApproval[]>(ctx, '/approvals'));
  await store.refresh();
  ctx.effect(() => ctx.miniProjections.register('approvals', store));
  const mode = conversationMode<ApprovalMode>(
    ctx,
    'approval-mode',
    'approval-mode',
    () => (ctx.fiber.effectiveConfig as ApprovalConfig).defaultMode,
  );
  const id = ctx.fiber.entry!.options.id;
  ctx.on('browser/configured', (entry) => {
    if (entry === id) mode.refreshDraft();
  });
  ctx.provide('miniApprovals', {
    mode,
    get: store.get,
    subscribe: store.subscribe,
    async decide(id, choice) {
      await browserRequest(ctx, '/approvals', payload('POST', { id, choice }));
    },
  });
}
