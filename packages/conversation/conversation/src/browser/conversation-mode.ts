import type { Context } from 'mini-harness/cordis';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';

export interface ConversationMode<T extends string, View extends string = T> {
  get(): T | View | undefined;
  set(mode: T): Promise<void>;
  subscribe(listener: () => void, signal: AbortSignal): void;
}

/** A session value with an independent workspace draft before the first message. */
export function conversationMode<T extends string, View extends string = T>(
  ctx: Context,
  endpoint: string,
  projection: string,
  initial: () => T,
): ConversationMode<T, View> {
  const selection = ctx.miniSelection;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const draftModes = new Map<string, T>();
  const changes = new EventTarget();
  let persisted: View | undefined;
  let revision = 0;
  const path = (id: string) => '/sessions/' + encodeURIComponent(id) + '/' + endpoint;
  const changed = () => changes.dispatchEvent(new Event('change'));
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
      const mode = await browserRequest<View>(ctx, path(id), { signal });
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
  ctx.on('browser/configured', (id) => {
    if (id === ctx.fiber.entry?.options.id && !selection.activeConversation) changed();
  });
  ctx.effect(() =>
    ctx.miniProjections.register(projection, {
      async sync(_revision, reconnect, id) {
        if (reconnect || !id || selection.activeConversation === id) await refresh();
      },
    }),
  );
  ctx.on('conversation/initialize', async (workspace, id) => {
    const mode = draftModes.get(workspace);
    if (mode !== undefined) await browserRequest(ctx, path(id), payload('PATCH', { mode }));
    draftModes.delete(workspace);
  });
  return {
    get,
    set,
    subscribe(listener, signal) {
      changes.addEventListener('change', listener, { signal });
    },
  };
}
