import { Context } from '@mini-harness/cordis';
export { entryAddress } from './entry-address.ts';

/** Opaque, identity-compared runtime scope. Scope routing is not an access boundary. */
export type ScopeKey = object;
const scopeTag = Symbol('mini-harness.scope');
const scopeParent = Symbol('mini-harness.scope-parent');

export function createScopeKey(parent?: () => ScopeKey | undefined): ScopeKey {
  return Object.freeze({ [scopeParent]: parent });
}

export function scopeParentOf(key: ScopeKey) {
  return (key as { [scopeParent]?: () => ScopeKey | undefined })[scopeParent]?.();
}

/** Nearest scope first. */
export function scopeChainOf(key?: ScopeKey): ScopeKey[] {
  const chain = new Set<ScopeKey>();
  for (; key; key = scopeParentOf(key)) {
    if (chain.has(key)) throw new Error('Cyclic scope ancestry');
    chain.add(key);
  }
  return [...chain];
}

/** Rank visible contributions by nearest scope, then descending priority. */
export function rankScoped<T extends { scope?: ScopeKey; priority: number }>(
  key: ScopeKey | undefined,
  entries: Iterable<T>,
) {
  const ancestry = [...scopeChainOf(key), undefined];
  return [...entries]
    .filter(({ scope }) => ancestry.includes(scope))
    .sort((a, b) => ancestry.indexOf(a.scope) - ancestry.indexOf(b.scope) || b.priority - a.priority);
}

export function sameRank(
  a: { scope?: ScopeKey; priority: number },
  b?: { scope?: ScopeKey; priority: number },
) {
  return b !== undefined && a.scope === b.scope && a.priority === b.priority;
}

/** Tag a newly created context whose lifetime is already owned by Cordis. */
export function tagScope(ctx: Context, key: ScopeKey) {
  Object.defineProperty(ctx, scopeTag, { value: key });
  return ctx;
}

export function scopeOf(ctx: Context): ScopeKey | undefined {
  return (ctx as Context & { [scopeTag]?: ScopeKey })[scopeTag];
}

/** Provide application resources in the application's service slots, with the declaring Fiber as owner. */
export function applicationResources(ctx: Context) {
  return ctx.extend({ [Context.isolate]: ctx[Context.root][Context.isolate] });
}

/** Route to unscoped listeners and listeners on the target's ancestry. */
export function scopeTarget(base: Context, key = scopeOf(base)) {
  const filter = base[Context.filter];
  return base.extend({
    [Context.filter](ctx: Context) {
      const scope = scopeOf(ctx);
      return (!filter || filter.call(base, ctx)) && (!scope || scopeChainOf(key).includes(scope));
    },
  });
}

/** Named contribution layers shared by registries. */
export class ScopedLayers<T> {
  private readonly layers = new Map<ScopeKey | undefined, Map<string, T>>();

  add(scope: ScopeKey | undefined, name: string, value: T) {
    const layer = this.layers.get(scope) ?? new Map<string, T>();
    if (layer.has(name)) throw new Error('Duplicate entry in scope: ' + name);
    layer.set(name, value);
    this.layers.set(scope, layer);
    return () => {
      if (layer.get(name) !== value) return;
      layer.delete(name);
      if (!layer.size) this.layers.delete(scope);
    };
  }

  chain(scope?: ScopeKey) {
    return [...scopeChainOf(scope), undefined].flatMap((key) => {
      const layer = this.layers.get(key);
      return layer ? [layer] : [];
    });
  }
}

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

declare module '@mini-harness/cordis' {
  interface Context {
    harnessProfileScopes: ProfileScopes;
  }
  interface Events {
    'profile/scopes-forgotten'(keys: readonly ScopeAddress[]): void;
  }
}

/** Persistent address in a Profile, not a runtime scope key. */
export type ScopeAddress = `${string}:${string}`;

const scopeAddressPattern = /^[a-z][a-z0-9-]*:[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export function isScopeAddress(value: string): value is ScopeAddress {
  return scopeAddressPattern.test(value);
}
