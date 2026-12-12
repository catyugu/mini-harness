import type { Context } from '@catyugu/mini-harness/cordis';
import type { ClientSession, CurrentSession } from '../../index.ts';
import { createNotifier } from '@mini-harness/ui-runtime/observable';

/** One visit binding shared by the default view and feature plugins. */
export function selectedSession(ctx: Context) {
  let session: ClientSession | undefined;
  let lifetime = new AbortController();
  let unsubscribe: (() => void) | undefined;
  const changes = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const identities = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const current: CurrentSession = {
    identity: {
      getSnapshot: () => session?.id,
      subscribe: identities.subscribe,
    },
    get signal() {
      return lifetime.signal;
    },
    current: () => session,
    getSnapshot: () => session?.getSnapshot(),
    subscribe: changes.subscribe,
  };
  function select() {
    unsubscribe?.();
    lifetime.abort();
    lifetime = new AbortController();
    const id = ctx.miniSelection.activeConversation;
    session = id
      ? ctx.miniSessions.acquire(id, AbortSignal.any([ctx.fiber.signal, lifetime.signal]))
      : undefined;
    unsubscribe = session?.subscribe(changes.notify);
    identities.notify();
    changes.notify();
  }
  ctx.effect(() => () => {
    unsubscribe?.();
    lifetime.abort();
  });
  return {
    current,
    start() {
      ctx.on('selection/changed', select);
      select();
    },
  };
}
