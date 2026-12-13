import { AsyncLocalStorage } from 'node:async_hooks';
import type { EntryTree, EntryOptions } from '@catyugu/mini-harness/cordis-loader';
import { DomainError } from '@mini-harness/platform/errors';

/** Persistent address in a Profile, not a runtime scope key. */
export type ScopeAddress = `${string}:${string}`;

export const pluginIdPattern = /^(?:core:)?[a-z][a-z0-9-]{0,63}$/;
export const scopeAddressPattern = /^[a-z][a-z0-9-]*:[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export function isScopeAddress(value: string): value is ScopeAddress {
  return scopeAddressPattern.test(value);
}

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

export type ConfigurationTarget = 'profile' | 'home';

/** Raw source values; evaluation belongs to the Entry's Config pipeline. */
export interface EntryConfiguration {
  config: unknown;
  inherited: unknown;
  override: unknown | null;
  version: string;
  editable: boolean;
  reason?: string;
}

export interface ConfigurationEdit {
  target?: ConfigurationTarget;
  version: string;
  restore?: boolean;
  /** Activate this Entry in the same checked configuration transaction. */
  enable?: true;
}

export interface ProfileConfigurationStore {
  readonly source: string;
  readonly settings: ProfileConfiguration;
  assertWritable(): void;
  configuration(id: string, target?: ConfigurationTarget): EntryConfiguration;
  update(patches: unknown, signal?: AbortSignal): Promise<void>;
  remove(ids: readonly string[], signal?: AbortSignal, version?: string): Promise<void>;
  editConfig(
    id: string,
    edit: (current: Record<string, unknown>) => Record<string, unknown>,
    signal?: AbortSignal,
    options?: ConfigurationEdit,
  ): Promise<void>;
}

export type ProfileEntry = Partial<Omit<EntryOptions, 'id' | 'resources' | 'placement'>> & {
  id: string;
  required?: boolean;
};

export interface ProfileConfiguration {
  plugins: ProfileEntry[];
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessLoader: EntryTree;
    harnessProfile: ProfileConfigurationStore;
  }
  interface Events {
    'profile/committed'(): void;
  }
}

/** Runtime settings values are data, never executable YAML expressions. */
export function assertData(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  if (Object.hasOwn(value, '__jsExpr'))
    throw new DomainError('invalid_input', 'JavaScript expressions are only allowed in local profile files');
  for (const item of Object.values(value)) assertData(item);
}

/** Root composition entries with their Loader identities, excluding dynamic scope instances. */
export function profileEntries(
  entries: readonly ProfileEntry[],
  prefix = '',
): { id: string; declaration: ProfileEntry }[] {
  return entries.flatMap((declaration) => {
    const id = prefix + declaration.id;
    return [{ id, declaration }, ...(declaration.group ? profileEntries(declaration.config, id + '/') : [])];
  });
}
