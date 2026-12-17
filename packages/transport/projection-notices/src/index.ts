import { Service, type Context } from '@mini-harness/cordis';
import { changesEndpoint, type ProjectionNotice } from './shared.ts';

type ChangesListener = (notice: ProjectionNotice) => void;

export interface ProjectionPort {
  /** Register a projection domain for the calling Fiber. */
  register(domain: string): () => void;
  invalidate(domain: string, resourceId?: string): void;
  snapshot(): Extract<ProjectionNotice, { type: 'snapshot' }>;
  subscribe(listener: ChangesListener): () => void;
}

class ProjectionChanges implements ProjectionPort {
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

declare module '@mini-harness/cordis' {
  interface Context {
    harnessChanges: ProjectionPort;
  }
}
export default {
  inject: ['harnessRoutes'],
  provide: ['harnessChanges'],
  apply(ctx: Context) {
    const changes = Service.track(new ProjectionChanges());
    ctx.provide('harnessChanges', changes);
    ctx.harnessRoutes.register(changesEndpoint, (_, { stream, response }) => {
      response.once('close', changes.subscribe(stream.send));
      stream.send(changes.snapshot());
      return stream.closed;
    });
  },
};
