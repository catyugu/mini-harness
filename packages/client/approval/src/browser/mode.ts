import type { ApprovalMode } from '@mini-harness/approval/shared';
import type { Context } from 'mini-harness/cordis';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { createResourceProvider } from '@mini-harness/ui-runtime/resource';
import { approvalEndpoints } from '@mini-harness/approval/endpoints';

export interface ApprovalModeModel {
  getSnapshot(): ApprovalMode | undefined;
  subscribe(listener: () => void): () => void;
  set(mode: ApprovalMode): Promise<void>;
}

/** Session resources and workspace drafts have separate, stable identities. */
export function createApprovalMode(
  ctx: Context,
  initial: () => ApprovalMode,
): ApprovalModeModel & { refreshDraft(): void } {
  const selection = ctx.miniSelection;
  const drafts = new Map<string, ApprovalMode>();
  const listeners = new Set<() => void>();
  const provider = createResourceProvider(
    {
      key: (id: string) => id,
      load: (id, signal) => remoteCall(ctx, approvalEndpoints.readMode, { id }, signal),
    },
    ctx.fiber.signal,
    (error) => ctx.logger.error(error),
  );
  const resource = provider.follow(ctx.miniSessions.current.identity, ctx.fiber.signal);
  const changed = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  };
  ctx.effect(() => resource.subscribe(changed));
  ctx.effect(() => selection.subscribe(changed));
  ctx.effect(() => () => provider.dispose());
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
    getSnapshot: () =>
      selection.activeConversation
        ? resource.getSnapshot().data
        : (drafts.get(selection.selectedWorkspace ?? '') ?? initial()),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async set(mode) {
      const id = selection.activeConversation;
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
