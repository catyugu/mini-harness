import type { ProjectionNotice } from './shared/projection-notice.ts';

export type ChangesListener = (notice: ProjectionNotice) => void;

export interface ProjectionPort {
  /** Register a projection domain for the calling Fiber. */
  register(domain: string): () => void;
  invalidate(domain: string, resourceId?: string): void;
  snapshot(): Extract<ProjectionNotice, { type: 'snapshot' }>;
  subscribe(listener: ChangesListener): () => void;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessChanges: ProjectionPort;
  }
}
