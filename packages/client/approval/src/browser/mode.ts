import type { ApprovalMode } from '@mini-harness/approval/shared';
import type { Context } from '@catyugu/mini-harness/cordis';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider, type ResourceProvider } from '@mini-harness/ui-runtime/resource';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import { approvalEndpoints } from '@mini-harness/approval/endpoints';

export interface ApprovalModeModel {
  source: ResourceProvider<string, ApprovalMode>['source'];
  draft: Observable<ApprovalMode>;
  set(sessionId: string | undefined, mode: ApprovalMode): Promise<void>;
}

/** Session resources and workspace drafts have separate, stable identities. */
export function createApprovalMode(
  ctx: Context,
  initial: () => ApprovalMode,
): ApprovalModeModel & { refreshDraft(): void } {
  const selection = ctx.miniSelection;
  const drafts = new Map<string, ApprovalMode>();
  const { subscribe, notify: changed } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const provider = createResourceProvider(
    {
      key: (id: string) => id,
      load: (id, signal) => remoteCall(ctx, approvalEndpoints.readMode, { id }, signal),
    },
    ctx.fiber,
    (error) => ctx.logger.error(error),
  );
  ctx.effect(() => selection.subscribe(changed));

  ctx.miniProjections.register('approval-mode', {
    sync(_revision, reconnect, id) {
      return provider.invalidate((key) => reconnect || !id || key === id);
    },
  });
  ctx.on('conversation/draft-options', (workspace, options) => {
    const mode = drafts.get(workspace);
    if (mode !== undefined) options['approval-mode'] = mode;
  });
  ctx.on('conversation/created', (workspace, options) => {
    if (options['approval-mode'] === drafts.get(workspace) && drafts.delete(workspace)) changed();
  });
  return {
    source: provider.source,
    draft: { getSnapshot: () => drafts.get(selection.selectedWorkspace ?? '') ?? initial(), subscribe },
    async set(id, mode) {
      if (id) {
        await remoteCall(ctx, approvalEndpoints.writeMode, { id, mode });
        await provider.invalidate((key) => key === id);
      } else if (selection.selectedWorkspace) {
        drafts.set(selection.selectedWorkspace, mode);
        changed();
      }
    },
    refreshDraft: changed,
  };
}
