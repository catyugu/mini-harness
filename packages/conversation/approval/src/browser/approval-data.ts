import { browserRequest, payload } from '@mini-harness/ui-runtime/http';
import type { Context } from 'mini-harness/cordis';
import type { ApprovalChoice, ApprovalMode, PendingApproval } from '../shared/approval.ts';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';

export interface ApprovalsData {
  get(): readonly PendingApproval[];
  mode(): ApprovalMode | undefined;
  setMode(mode: ApprovalMode): Promise<void>;
  subscribeMode(listener: () => void, signal: AbortSignal): void;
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
  const selection = ctx.miniSelection;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const draftModes = new Map<string, ApprovalMode>();
  const changes = new EventTarget();
  let persisted: ApprovalMode | undefined;
  let revision = 0;
  const path = (id: string) => '/sessions/' + encodeURIComponent(id) + '/approval-mode';
  const changed = () => changes.dispatchEvent(new Event('change'));
  function mode() {
    const id = selection.activeConversation;
    if (id) return persisted;
    const workspace = selection.selectedWorkspace;
    return (workspace && draftModes.get(workspace)) || 'standard';
  }
  async function setMode(mode: ApprovalMode) {
    const id = selection.activeConversation;
    if (id) {
      if (persisted === undefined) throw new Error('Approval mode is unavailable');
      const visit = selection.signal;
      await browserRequest(ctx, path(id), payload('PATCH', { mode }));
      if (!visit.aborted) await refresh();
    } else if (selection.selectedWorkspace) {
      draftModes.set(selection.selectedWorkspace, mode);
      changed();
    }
  }
  async function refresh() {
    const id = selection.activeConversation;
    if (!id) return;
    const visit = selection.signal;
    const signal = AbortSignal.any([ctx.fiber.signal, visit]);
    const request = ++revision;
    try {
      const mode = await browserRequest<ApprovalMode>(ctx, path(id), { signal });
      if (!signal.aborted && request === revision) {
        persisted = mode;
        changed();
      }
    } catch (error) {
      if (!signal.aborted && request === revision) {
        persisted = undefined;
        changed();
        throw error;
      }
    }
  }
  function selected() {
    const current = selection.signal;
    persisted = undefined;
    changed();
    void refresh().catch((error) => {
      if (current === selection.signal && error?.name !== 'AbortError') report(error);
    });
  }
  selection.subscribe(selected, ctx.fiber.signal);
  selected();
  ctx.effect(() =>
    ctx.miniProjections.register('approval-mode', {
      async sync(_revision, reconnect, id) {
        if (reconnect || !id || selection.activeConversation === id) await refresh();
      },
    }),
  );
  ctx.on('conversation/initialize', async (workspace, id) => {
    const mode = draftModes.get(workspace);
    if (mode && mode !== 'standard')
      await browserRequest(ctx, path(id), payload('PATCH', { mode }));
    draftModes.delete(workspace);
  });
  ctx.provide('miniApprovals', {
    mode,
    setMode,
    subscribeMode(listener, signal) {
      changes.addEventListener('change', listener, { signal });
    },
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
