import { Service, type Fiber } from 'mini-harness/cordis';
import type { ProjectionNotice } from '@mini-harness/transport/projection-notice';
import type { BrowserProjection, BrowserProjectionPort } from './projection-api.ts';

/** Features own snapshots; the runtime only routes invalidation notices to live owners. */
export class BrowserProjections implements BrowserProjectionPort {
  private readonly subscribers = new Map<
    string,
    Set<{ projection: BrowserProjection; owner: Fiber; failed: boolean }>
  >();

  constructor(private readonly report: (domain: string, error: unknown) => void = () => {}) {}

  register(domain: string, projection: BrowserProjection) {
    const owner = Service.caller(this).fiber;
    return owner.effect(() => {
      let listeners = this.subscribers.get(domain);
      if (!listeners) this.subscribers.set(domain, (listeners = new Set()));
      const lease = { projection, owner, failed: false };
      listeners.add(lease);
      return () => {
        listeners.delete(lease);
        if (!listeners.size) this.subscribers.delete(domain);
      };
    });
  }

  async dispatch(event: ProjectionNotice) {
    const updates: Promise<void>[] = [];
    for (const [domain, listeners] of this.subscribers) {
      if (event.type === 'change' && event.domain !== domain) continue;
      const revision =
        event.type === 'change'
          ? event.revision
          : Object.hasOwn(event.revisions, domain)
            ? (event.revisions[domain] ?? 0)
            : 0;
      for (const lease of [...listeners])
        updates.push(
          Promise.resolve().then(async () => {
            if (!listeners.has(lease) || lease.owner.signal.aborted) return;
            try {
              await lease.owner.run(() => {
                if (!listeners.has(lease)) return;
                return lease.projection.sync(
                  revision,
                  event.type === 'snapshot',
                  event.type === 'change' ? event.resourceId : undefined,
                );
              });
              lease.failed = false;
            } catch (error) {
              if (listeners.has(lease) && !lease.owner.signal.aborted && !lease.failed)
                this.report(domain, error);
              lease.failed = true;
            }
          }),
        );
    }
    await Promise.allSettled(updates);
  }
}
