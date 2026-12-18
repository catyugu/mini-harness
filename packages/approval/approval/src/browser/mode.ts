import { draftOption } from '@mini-harness/conversation-composer/client';
import { ConfigSchema, type ApprovalMode } from '../index.ts';
import type { BrowserConfigSource } from '@mini-harness/browser-profile/client';
import type { SelectionPort } from '@mini-harness/session-selection/client';
import { Check } from 'typebox/value';
import type { Context } from '@mini-harness/cordis';
import { createResourceProvider, createNotifier } from '@mini-harness/ui-runtime';
import type { ApprovalModeModel } from '../client.ts';

/** Session resources and workspace drafts have separate, stable identities. */
export function createApprovalMode(ctx: Context, defaults: BrowserConfigSource): ApprovalModeModel {
  const remote = ctx['remote.approval'];
  const selection: Pick<SelectionPort, 'selectedWorkspace' | 'subscribe'> = ctx.miniSelection;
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
  for (const source of [selection, defaults]) ctx.effect(() => source.subscribe(changed));

  ctx.miniProjections.register('approval-mode', {
    sync(_revision, reconnect, id) {
      return provider.invalidate((key) => reconnect || !id || key === id);
    },
  });
  return {
    source: provider.source,
    draft: {
      getSnapshot() {
        const draft = drafts.get(selection.selectedWorkspace ?? '');
        if (draft !== undefined) return draft;
        const config = defaults.getSnapshot()?.config;
        if (!Check(ConfigSchema, config)) throw new Error('Approval configuration is unavailable');
        return config.defaultMode;
      },
      subscribe,
    },
    async set(id, mode) {
      if (id) {
        await remote.writeMode({ id, mode });
        await provider.invalidate((key) => key === id);
      } else if (selection.selectedWorkspace) {
        drafts.set(selection.selectedWorkspace, mode);
      }
    },
  };
}
