import type { Context } from '@catyugu/mini-harness/cordis';
import type { ScopeKey } from './scopes.ts';
import { Check } from 'typebox/value';
import type { Static, TSchema } from 'typebox';
import type { StandardSchemaV1 } from '@standard-schema/spec';

import type { ScopeAddress, ProfileEntry } from '@mini-harness/cordis-include/profile';

/** A domain's binding from persistent composition to a runtime identity. */
export interface ScopeBinding {
  key: ScopeKey;
  parent?: ScopeAddress;
}

export type ScopeResolver = (id: string) => ScopeBinding | undefined;

export interface ProfileScopes {
  /** Register a domain resolver for the lifetime of its owning Fiber. */
  register(owner: Context, namespace: string, resolve: ScopeResolver): () => void;
  /** Notify configured compositions after membership changes. Lifecycle callbacks only schedule work. */
  changed(address: ScopeAddress): Promise<void>;
  /** Wait for the composition from a runtime handler, subject to cancellation. */
  resolve(address: ScopeAddress, signal?: AbortSignal): Promise<Context>;
  context(address?: ScopeAddress | null): Context;
  address(address: ScopeAddress): readonly ScopeAddress[];
  forget(keys: readonly ScopeAddress[], signal: AbortSignal): Promise<void>;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessProfileScopes: ProfileScopes;
  }
  interface Events {
    'profile/scopes-forgotten'(keys: readonly ScopeAddress[]): void;
  }
}

export type { ProfileConfiguration, ProfileEntry, ScopeAddress } from '@mini-harness/cordis-include/profile';

/** A synchronous native Cordis configuration schema backed by JSON Schema. */
export function defineConfig<S extends TSchema>(
  schema: S,
  refine?: (config: Readonly<Static<S>>) => string | undefined,
): StandardSchemaV1<unknown, Static<S>> & { jsonSchema: S } {
  return {
    jsonSchema: schema,
    '~standard': {
      version: 1,
      vendor: 'mini-harness',
      validate(value) {
        const candidate = configDefaults(schema, structuredClone(value ?? {}));
        if (
          !Check(schema, candidate) ||
          !candidate ||
          typeof candidate !== 'object' ||
          Array.isArray(candidate)
        )
          return { issues: [{ message: 'Invalid configuration' }] };
        const config = candidate as Static<S>;
        const issue = refine?.(config);
        return issue ? { issues: [{ message: issue }] } : { value: config };
      },
    },
  };
}

function configDefaults(schema: Record<string, any>, value: any): any {
  if (value === undefined && Object.hasOwn(schema, 'default')) value = structuredClone(schema.default);
  if (schema.type === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, property] of Object.entries(schema.properties ?? {})) {
      if (!property || typeof property !== 'object' || Array.isArray(property))
        throw new Error('Invalid plugin config property');
      const item = configDefaults(
        property as Record<string, unknown>,
        Object.hasOwn(value, key) ? value[key] : undefined,
      );
      if (item !== undefined)
        Object.defineProperty(value, key, {
          value: item,
          enumerable: true,
          writable: true,
          configurable: true,
        });
    }
  }
  return value;
}

export { assertData } from '@mini-harness/cordis-include/profile';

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
