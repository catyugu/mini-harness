import { AsyncLocalStorage } from 'node:async_hooks';
import type { EntryTree, EntryOptions } from 'mini-harness/cordis';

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
  assertWritable(): void;
  update(patch: unknown, signal?: AbortSignal): Promise<ProfileConfiguration>;
  patchConfig(path: readonly string[], fields: Record<string, unknown>, signal?: AbortSignal): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export type ProfileEntry = Partial<Omit<EntryOptions, 'id' | 'entries' | 'resources' | 'placement'>> & {
  id: string;
  entries?: readonly ProfileEntry[];
  required?: boolean;
  browser?: string | false;
  browserFor?: string;
  browserSource?: string;
  styles?: string[];
  stylesSource?: string;
};

export interface ProfileConfiguration {
  detached?: boolean;
  plugins: ProfileEntry[];
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessLoader: EntryTree;
    harnessProfile: ProfileConfigurationStore;
  }
}
