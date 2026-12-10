import type { ApprovalMode } from '@mini-harness/approval/shared';
import type { Context } from 'mini-harness/cordis';
import { remoteCall } from '@mini-harness/ui-runtime/remote';
import { approvalEndpoints } from '@mini-harness/approval/endpoints';

export interface ApprovalModeModel {
  getSnapshot(): ApprovalMode | undefined;
  subscribe(listener: () => void): () => void;
  set(mode: ApprovalMode): Promise<void>;
}

/** A session value with an independent workspace draft before the first message. */
export function createApprovalMode(
  ctx: Context,
  initial: () => ApprovalMode,
): ApprovalModeModel & { refreshDraft(): void } {
  const endpoint = 'approval-mode';
  const listeners = new Set<() => void>();
  const selection = ctx.miniSelection;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const draftModes = new Map<string, ApprovalMode>();
  let persisted: ApprovalMode | undefined;
  let reading: AbortController | undefined;
  const changed = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  };
  function get() {
    const id = selection.activeConversation;
    if (id) return persisted;
    const workspace = selection.selectedWorkspace;
    return (workspace && draftModes.get(workspace)) || initial();
  }
  async function set(mode: ApprovalMode) {
    const id = selection.activeConversation;
    if (id) {
      if (get() === undefined) throw new Error('Conversation mode is unavailable');
      const visit = selection.signal;
      const accepted = await remoteCall(ctx, approvalEndpoints.writeMode, { id, mode }, visit);
      if (!visit.aborted) {
        reading?.abort();
        update(accepted);
      }
    } else if (selection.selectedWorkspace) {
      draftModes.set(selection.selectedWorkspace, mode);
      changed();
    }
  }
  function update(mode: ApprovalMode | undefined) {
    if (persisted === mode) return;
    persisted = mode;
    changed();
  }
  async function refresh() {
    const id = selection.activeConversation;
    if (!id) return;
    reading?.abort();
    reading = new AbortController();
    const signal = AbortSignal.any([ctx.fiber.signal, selection.signal, reading.signal]);
    try {
      const mode = await remoteCall(ctx, approvalEndpoints.readMode, { id }, signal);
      if (!signal.aborted) update(mode);
    } catch (error) {
      if (!signal.aborted) {
        update(undefined);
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
  ctx.on('selection/changed', selected);
  selected();
  ctx.miniProjections.register('approval-mode', {
    async sync(_revision, reconnect, id) {
      if (reconnect || !id || selection.activeConversation === id) await refresh();
    },
  });
  ctx.on('conversation/draft-options', (workspace, options) => {
    const mode = draftModes.get(workspace);
    if (mode !== undefined) options[endpoint] = mode;
  });
  ctx.on('conversation/created', (workspace, options) => {
    if (options[endpoint] === draftModes.get(workspace)) draftModes.delete(workspace);
  });
  return {
    getSnapshot: get,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set,
    refreshDraft() {
      if (!selection.activeConversation) changed();
    },
  };
}
