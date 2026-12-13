import type { Observable } from './browser/observable.ts';

/** Feature-owned live projections subscribe without coupling the browser boot to their data. */
export interface BrowserProjection {
  sync(revision: number, reconnect: boolean, id?: string): Promise<void> | void;
}

export interface BrowserProjectionPort {
  /** Register for the calling Fiber; the return value permits early withdrawal. */
  register(domain: string, projection: BrowserProjection): () => void;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    miniProjections: BrowserProjectionPort;
    miniBrowserProfile: {
      refresh(): Promise<void>;
      readonly failures: Observable<ReadonlyMap<string, string>>;
    };
  }
  interface Events {
    'browser/error'(error: Error): void;
  }
}

export { createNotifier } from './browser/observable.ts';
export type { Observable } from './browser/observable.ts';
export { createResourceProvider } from './browser/resource.ts';
export type { Resource, ResourceProvider, ResourceSnapshot } from './browser/resource.ts';
export { RemoteStore } from './browser/remote-store.ts';
export {
  browserPluginId,
  clientConfig,
  settingsNumberField,
  settingsTextField,
  SettingsFormModel,
} from './browser/config.ts';
export type {
  ConfigForm,
  ConfigSnapshotView,
  SettingsFieldSpec,
  SettingsFieldState,
  SettingsFieldWrite,
  SettingsFormState,
} from './browser/config.ts';
