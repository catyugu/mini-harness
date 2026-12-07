import { browserRequest, data, payload } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import type { ApprovalChoice, ShellApproval } from '../shared/approval.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';

export interface ShellApprovalsData {
  get(): readonly ShellApproval[];
  subscribe(listener: () => void, signal: AbortSignal): void;
  decide(id: string, choice: ApprovalChoice): Promise<void>;
  revoke(sessionId: string): Promise<void>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniShellApprovals: ShellApprovalsData;
  }
}

export default {
  inject: ['miniProjections'],
  provide: ['miniShellApprovals'],
  async apply(ctx: Context) {
    const store = new RemoteStore(() => browserRequest<ShellApproval[]>(ctx, '/shell/approvals'));
    await store.refresh();
    ctx.effect(() => ctx.miniProjections.register('shell-approvals', store));
    ctx.provide('miniShellApprovals', {
      get: store.get,
      subscribe: store.subscribe,
      async decide(id, choice) {
        await data('/shell/approvals', payload('POST', { id, choice }));
        await store.refresh();
      },
      async revoke(sessionId) {
        await data('/sessions/' + encodeURIComponent(sessionId) + '/shell/approved-commands', {
          method: 'DELETE',
        });
        await store.refresh();
      },
    });
  },
};
