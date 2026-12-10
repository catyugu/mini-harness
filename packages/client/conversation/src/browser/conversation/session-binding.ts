import type { Context } from 'mini-harness/cordis';
import type { ClientSession } from '../session-data/api.ts';

/** A view owns a reference to its selected Session, never a copy of its state. */
export function bindSelectedSession(ctx: Context) {
  let session: ClientSession | undefined;
  let lifetime: AbortController | undefined;
  let unsubscribe: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  };
  function select() {
    unsubscribe?.();
    lifetime?.abort();
    lifetime = new AbortController();
    const id = ctx.miniSelection.activeConversation;
    session = id
      ? ctx.miniSessions.acquire(
          id,
          AbortSignal.any([ctx.fiber.signal, ctx.miniSelection.signal, lifetime.signal]),
        )
      : undefined;
    unsubscribe = session?.subscribe(notify);
    notify();
  }
  ctx.on('selection/changed', select);
  ctx.effect(() => () => {
    unsubscribe?.();
    lifetime?.abort();
    listeners.clear();
  });
  select();
  return {
    current: () => session,
    getSnapshot: () => session?.getSnapshot(),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
