import { browserRequest, payload } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import type { ApprovalChoice, ApprovalMode, PendingApproval } from '../shared/approval.ts';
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
  revoke(sessionId: string): Promise<void>;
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
  ctx.provide('miniApprovals', {
    mode: conversationMode<ApprovalMode>(ctx, 'approval-mode', 'approval-mode', 'standard'),
    get: store.get,
    subscribe: store.subscribe,
    async decide(id, choice) {
      await browserRequest(ctx, '/approvals', payload('POST', { id, choice }));
      await store.refresh();
    },
    async revoke(sessionId) {
      await browserRequest(ctx, '/sessions/' + encodeURIComponent(sessionId) + '/approvals', {
        method: 'DELETE',
      });
      await store.refresh();
    },
  });
}
