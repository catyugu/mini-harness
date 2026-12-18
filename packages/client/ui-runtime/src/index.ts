/** Feature-owned live projections subscribe without coupling the browser boot to their data. */
export interface BrowserProjection {
  sync(revision: number, reconnect: boolean, id?: string): Promise<void> | void;
}

export interface BrowserProjectionPort {
  /** Register for the calling Fiber; the return value permits early withdrawal. */
  register(domain: string, projection: BrowserProjection): () => void;
}

declare module '@mini-harness/cordis' {
  interface Context {
    miniProjections: BrowserProjectionPort;
  }
  interface Events {
    'browser/error'(error: Error): void;
  }
}

export { createBinding, createNotifier } from './browser/observable.ts';
export type { Observable } from './browser/observable.ts';
export { createResourceProvider } from './browser/resource.ts';
export type { Resource, ResourceProvider, ResourceSnapshot } from './browser/resource.ts';
export { RemoteStore } from './browser/remote-store.ts';
