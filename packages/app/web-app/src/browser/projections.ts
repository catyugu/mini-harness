import { Service, type Fiber } from '@mini-harness/cordis';
import type { ProjectionNotice } from '@mini-harness/transport/projection-notice';
import type { BrowserProjection, BrowserProjectionPort } from '@mini-harness/ui-runtime';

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
    const change = event.type === 'change';
    const domains = change
      ? ([[event.domain, this.subscribers.get(event.domain)]] as const)
      : this.subscribers;
    const updates = [];
    for (const [domain, listeners] of domains) {
      if (!listeners) return;
      const revision = change
        ? event.revision
        : (Object.hasOwn(event.revisions, domain) && event.revisions[domain]) || 0;
      for (const lease of listeners)
        updates.push(
          lease.owner
            .run(() => {
              if (listeners.has(lease))
                return lease.projection.sync(revision, !change, change ? event.resourceId : undefined);
            })
            .then(
              () => {
                lease.failed = false;
              },
              (error) => {
                if (listeners.has(lease) && !lease.owner.signal.aborted && !lease.failed)
                  this.report(domain, error);
                lease.failed = true;
              },
            ),
        );
    }
    await Promise.allSettled(updates);
  }
}
