import { Service } from '@catyugu/mini-harness/cordis';
import type { ProjectionNotice } from './shared/projection-notice.ts';

type ChangesListener = (notice: ProjectionNotice) => void;

export interface ProjectionPort {
  /** Register a projection domain for the calling Fiber. */
  register(domain: string): () => void;
  invalidate(domain: string, resourceId?: string): void;
  snapshot(): Extract<ProjectionNotice, { type: 'snapshot' }>;
  subscribe(listener: ChangesListener): () => void;
}

export class ProjectionChanges implements ProjectionPort {
  private readonly domains = new Map<string, { mounts: number; revision: number }>();
  private readonly listeners = new Set<ChangesListener>();

  register(domain: string) {
    return Service.caller(this).effect(() => {
      let state = this.domains.get(domain);
      if (!state) this.domains.set(domain, (state = { mounts: 0, revision: 0 }));
      state.mounts++;
      const registered = state;
      return () => {
        registered.mounts--;
      };
    });
  }

  invalidate(domain: string, resourceId?: string) {
    const state = this.domains.get(domain);
    if (!state?.mounts) return;
    const notice: ProjectionNotice = {
      type: 'change',
      domain,
      revision: ++state.revision,
      ...(resourceId === undefined ? {} : { resourceId }),
    };
    for (const send of this.listeners) send(notice);
  }

  snapshot(): Extract<ProjectionNotice, { type: 'snapshot' }> {
    return {
      type: 'snapshot',
      revisions: Object.fromEntries([...this.domains].map(([domain, { revision }]) => [domain, revision])),
    };
  }

  subscribe(listener: ChangesListener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
