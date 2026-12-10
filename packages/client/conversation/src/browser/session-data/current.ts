import type { Context } from 'mini-harness/cordis';
import type { ClientSession, CurrentSession } from './api.ts';

/** One visit binding shared by the default view and feature plugins. */
export function selectedSession(ctx: Context) {
  let session: ClientSession | undefined;
  let lifetime = new AbortController();
  let unsubscribe: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const identities = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const current: CurrentSession = {
    identity: {
      getSnapshot: () => session?.id,
      subscribe(listener) {
        identities.add(listener);
        return () => {
          identities.delete(listener);
        };
      },
    },
    get signal() {
      return lifetime.signal;
    },
    current: () => session,
    getSnapshot: () => session?.getSnapshot(),
    subscribe,
  };
  function select() {
    unsubscribe?.();
    lifetime.abort();
    lifetime = new AbortController();
    const id = ctx.miniSelection.activeConversation;
    session = id
      ? ctx.miniSessions.acquire(id, AbortSignal.any([ctx.fiber.signal, lifetime.signal]))
      : undefined;
    unsubscribe = session?.subscribe(notify);
    for (const listener of identities) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
    notify();
  }
  ctx.effect(() => () => {
    unsubscribe?.();
    lifetime.abort();
    listeners.clear();
    identities.clear();
  });
  return {
    current,
    start() {
      ctx.on('selection/changed', select);
      select();
    },
  };
}
