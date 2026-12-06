import { AsyncLocalStorage } from 'node:async_hooks';
import type { EntryTree } from 'mini-harness/cordis';
import type { ProfileConfiguration, ScopeAddress } from './configuration.ts';

const lifecycle = new AsyncLocalStorage<{ loader: EntryTree; active: boolean }>();

export function inProfileLifecycle(loader: EntryTree): boolean {
  const operation = lifecycle.getStore();
  return operation?.loader === loader && operation.active;
}

/** Keep lifecycle provenance through calls into other Cordis services. */
export async function runProfileLifecycle<T>(loader: EntryTree, work: () => Promise<T>): Promise<T> {
  const operation = { loader, active: true };
  try {
    return await lifecycle.run(operation, work);
  } finally {
    operation.active = false;
  }
}

export interface ProfileConfigurationStore {
  readonly directory: string;
  readonly settings: ProfileConfiguration;
  update(patch: unknown, signal?: AbortSignal): Promise<ProfileConfiguration>;
  updateScopeEntry(
    scope: ScopeAddress,
    id: string,
    config: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<void>;
  forgetScopes(keys: ScopeAddress[], signal?: AbortSignal): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export interface LaunchOptions {
  flags?: readonly string[];
  patches?: readonly string[];
  detached?: boolean;
  signal?: AbortSignal;
  token?: string;
  announce?(message: string): void;
  shutdown(exitCode?: number): void;
  interactive: boolean;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessLoader: EntryTree;
    harnessProfile: ProfileConfigurationStore;
    harnessLaunch: LaunchOptions;
  }
  interface Events {
    'harness/ready'(): void | Promise<void>;
    'harness/start'(): void | Promise<void>;
    'harness/open'(): void | Promise<void>;
    'harness/seal'(): void;
    'harness/quiesce'(): void | Promise<void>;
    'harness/drain'(): void | Promise<void>;
    'profile/configure-scopes'(scopes: ProfileConfiguration['scopes']): void | Promise<void>;
    'profile/validate'(
      candidate: ProfileConfiguration,
      previous?: ProfileConfiguration,
    ): void | Promise<void>;
    'profile/scopes-forgotten'(keys: readonly ScopeAddress[]): void;
    'profile/graph-settled'(): void;
  }
}
