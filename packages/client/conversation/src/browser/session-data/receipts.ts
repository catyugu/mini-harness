import type { RunInfo } from '@mini-harness/conversation/stream';
import type { Context } from '@catyugu/mini-harness/cordis';
import { createNotifier } from '@mini-harness/ui-runtime/observable';

export function terminalResult(run?: Pick<RunInfo, 'id' | 'state'>): string | undefined {
  return run && (run.state === 'completed' || run.state === 'failed' || run.state === 'interrupted')
    ? run.id
    : undefined;
}

/** Browser-local acknowledgement of a result identity, independent of its live run state. */
export function createReceipts(ctx: Context) {
  const key = 'mini-harness-viewed-results';
  function read() {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
      if (stored && typeof stored === 'object')
        return new Map(
          Object.entries(stored).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
        );
    } catch (error) {
      ctx.logger.warn(error);
    }
    return new Map<string, string>();
  }
  let values = read();
  const { notify, subscribe } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const changed = (event: StorageEvent) => {
    if (event.key === key) {
      values = read();
      notify();
    }
  };
  window.addEventListener('storage', changed, { signal: ctx.fiber.signal });
  return {
    getSnapshot: (): ReadonlyMap<string, string> => values,
    subscribe,
    mark(id: string, result: string) {
      if (values.get(id) === result) return;
      values = new Map(values).set(id, result);
      try {
        localStorage.setItem(key, JSON.stringify(Object.fromEntries(values)));
      } catch (error) {
        ctx.logger.warn(error);
      }
      notify();
    },
  };
}
