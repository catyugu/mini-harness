import { AsyncLocalStorage } from 'node:async_hooks';
import type { EntryTree, EntryOptions } from '@mini-harness/cordis-loader';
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
  /** Default resolution parent for Profile-owned modules. */
  readonly file: string;
  readonly settings: ProfileConfiguration;
  readonly runtime: string | undefined;
  readonly toggles: readonly string[];
  /** Immutable declarations for the accepted revision, not live activation state. */
  entries(): ReturnType<typeof profileEntries>;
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

export interface ProfileEntryInput
  extends Omit<EntryOptions, 'id' | 'moduleParent' | 'resources' | 'placement'> {
  id?: string;
  runtime?: string;
}

export interface ProfileEntry extends ProfileEntryInput {
  id: string;
  /** Resolution anchor, not necessarily the file that declared the Entry. */
  moduleParent: string;
}

export interface ProfileConfiguration {
  plugins: ProfileEntry[];
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessLoader: EntryTree;
    harnessProfile: ProfileConfigurationStore;
  }
  interface Events {
    /** Synchronous, side-effect-free validation of candidate declarations. Throw to reject. */
    'profile/validate'(entries: ReturnType<typeof profileEntries>): void;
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

export function entryRuntime(entry: ProfileEntry, defaultRuntime?: string) {
  return entry.runtime ?? defaultRuntime;
}

/** Root composition entries with their Loader identities, excluding dynamic scope instances. */
export function profileEntries(
  entries: readonly ProfileEntry[],
  defaultRuntime?: string,
  parentId?: string,
): readonly {
  id: string;
  parentId: string | undefined;
  runtime: string | undefined;
  declaration: ProfileEntry;
}[] {
  return entries.flatMap((declaration) => {
    const id = parentId === undefined ? declaration.id : parentId + '/' + declaration.id;
    return [
      { id, parentId, runtime: entryRuntime(declaration, defaultRuntime), declaration },
      ...(declaration.group ? profileEntries(declaration.config, defaultRuntime, id) : []),
    ];
  });
}
