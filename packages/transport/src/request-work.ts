import { AsyncLocalStorage } from 'node:async_hooks';

// A request may remove its own route while awaiting configuration. Never join itself.
const current = new AsyncLocalStorage<AbortController>();

export class RequestWork {
  private readonly active = new Map<AbortController, { owner: object; work: Promise<unknown> }>();

  run<T>(owner: object, controller: AbortController, handle: () => T | Promise<T>) {
    const work = Promise.resolve().then(() => current.run(controller, handle));
    this.active.set(controller, { owner, work });
    return work.finally(() => this.active.delete(controller));
  }

  async close(owner?: object, reason?: unknown) {
    const pending: Promise<unknown>[] = [];
    for (const [controller, entry] of this.active) {
      if ((owner && entry.owner !== owner) || controller === current.getStore()) continue;
      controller.abort(reason);
      pending.push(entry.work);
    }
    await Promise.allSettled(pending);
  }
}
