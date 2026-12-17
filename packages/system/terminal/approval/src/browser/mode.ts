import { draftOption } from '@mini-harness/conversation-composer/client';
import { type ApprovalMode } from '../index.ts';
import type { Context } from '@mini-harness/cordis';
import { createResourceProvider, createNotifier } from '@mini-harness/ui-runtime';
import type { ApprovalModeModel } from '../client.ts';

/** Session resources and workspace drafts have separate, stable identities. */
export function createApprovalMode(
  ctx: Context,
  initial: () => ApprovalMode,
): ApprovalModeModel & { refreshDraft(): void } {
  const remote = ctx['remote.approval'];
  const selection = ctx.miniSelection;
  const { subscribe, notify: changed } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const drafts = draftOption<ApprovalMode>(ctx, 'approval-mode', changed);
  const provider = createResourceProvider(
    {
      key: (id: string) => id,
      load: (id, signal) => remote.readMode({ id }, signal),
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
  return {
    source: provider.source,
    draft: { getSnapshot: () => drafts.get(selection.selectedWorkspace ?? '') ?? initial(), subscribe },
    async set(id, mode) {
      if (id) {
        await remote.writeMode({ id, mode });
        await provider.invalidate((key) => key === id);
      } else if (selection.selectedWorkspace) {
        drafts.set(selection.selectedWorkspace, mode);
      }
    },
    refreshDraft: changed,
  };
}
