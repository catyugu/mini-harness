import { Service, type Fiber } from '@catyugu/mini-harness/cordis';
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
    const updates: Promise<void>[] = [];
    for (const [domain, listeners] of this.subscribers) {
      if (event.type === 'change' && event.domain !== domain) continue;
      let revision = 0;
      if (event.type === 'change') revision = event.revision;
      else if (Object.hasOwn(event.revisions, domain)) revision = event.revisions[domain] ?? 0;
      for (const lease of listeners)
        updates.push(
          lease.owner
            .run(() => {
              if (!listeners.has(lease)) return;
              return lease.projection.sync(
                revision,
                event.type === 'snapshot',
                event.type === 'change' ? event.resourceId : undefined,
              );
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
