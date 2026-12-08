import type { Context } from 'mini-harness/cordis';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';

export interface ConversationMode<T extends string, View extends string = T> {
  get(): T | View | undefined;
  set(mode: T): Promise<void>;
}

/** A session value with an independent workspace draft before the first message. */
export function conversationMode<T extends string, View extends string = T>(
  ctx: Context,
  endpoint: string,
  projection: string,
  initial: () => T,
): ConversationMode<T, View> & { refreshDraft(): void } {
  const selection = ctx.miniSelection;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const draftModes = new Map<string, T>();
  let persisted: View | undefined;
  let revision = 0;
  const path = (id: string) => '/sessions/' + encodeURIComponent(id) + '/' + endpoint;
  const changed = () =>
    void ctx.parallel('conversation/mode-changed', endpoint).catch((error) => ctx.logger.error(error));
  function get() {
    const id = selection.activeConversation;
    if (id) return persisted;
    const workspace = selection.selectedWorkspace;
    return (workspace && draftModes.get(workspace)) || initial();
  }
  async function set(mode: T) {
    const id = selection.activeConversation;
    if (id) {
      if (get() === undefined) throw new Error('Conversation mode is unavailable');
      const visit = selection.signal;
      const accepted = await browserRequest<View>(ctx, path(id), payload('PATCH', { mode }));
      if (!visit.aborted) {
        revision++;
        update(accepted);
      }
    } else if (selection.selectedWorkspace) {
      draftModes.set(selection.selectedWorkspace, mode);
      changed();
    }
  }
  function update(mode: View | undefined) {
    if (persisted === mode) return;
    persisted = mode;
    changed();
  }
  async function refresh() {
    const id = selection.activeConversation;
    if (!id) return;
    const visit = selection.signal;
    const signal = AbortSignal.any([ctx.fiber.signal, visit]);
    const request = ++revision;
    try {
      const mode = await browserRequest<View>(ctx, path(id), { signal });
      if (!signal.aborted && request === revision) update(mode);
    } catch (error) {
      if (!signal.aborted && request === revision) {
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
  ctx.effect(() =>
    ctx.miniProjections.register(projection, {
      async sync(_revision, reconnect, id) {
        if (reconnect || !id || selection.activeConversation === id) await refresh();
      },
    }),
  );
  ctx.on('conversation/draft-options', (workspace, options) => {
    const mode = draftModes.get(workspace);
    if (mode !== undefined) options[endpoint] = mode;
  });
  ctx.on('conversation/created', (workspace, options) => {
    if (options[endpoint] === draftModes.get(workspace)) draftModes.delete(workspace);
  });
  return {
    get,
    set,
    refreshDraft() {
      if (!selection.activeConversation) changed();
    },
  };
}

declare module 'mini-harness/cordis' {
  interface Events {
    'conversation/mode-changed'(endpoint: string): void;
  }
}
