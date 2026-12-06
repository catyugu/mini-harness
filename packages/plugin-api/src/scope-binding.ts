import { Context, FiberState, Service, type EntryOptions, type Plugin } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import { waitFor } from '@mini-harness/platform/wait';
import type {
  ProfileConfiguration,
  ProfileScopes,
  ScopeAddress,
  ScopeBinding,
  ScopeResolver,
  ScopeSettings,
} from './configuration.ts';
import { inProfileLifecycle, runProfileLifecycle } from './profile.ts';
import { applicationResources, tagScope, type ScopeKey } from './scopes.ts';

type Scopes = ProfileConfiguration['scopes'];
interface MountedScope {
  key: ScopeKey;
  parent: Context;
  context: Context;
  isolate: readonly string[];
  settings: ScopeSettings;
}

const sourcePrefix = 'scope-source:';

function hasComposition(scope: ScopeSettings | undefined): scope is ScopeSettings {
  return !!scope && (!!Object.keys(scope.entries ?? {}).length || !!scope.isolate?.length);
}

function scopeEntries(address: ScopeAddress, settings: ScopeSettings): EntryOptions[] {
  return Object.entries(settings.entries ?? {}).map(([id, { module, source, disabled, config, live }]) => {
    if (!module) throw new Error('Scoped entry requires a module: ' + address + '/' + id);
    return { id: address + '/' + id, module, source, disabled, config, live };
  });
}

export default {
  inject: ['harnessLoader'],
  apply(ctx) {
    const root = ctx[Context.root];
    const owner = applicationResources(ctx);
    const loader = ctx.harnessLoader;
    const lifetime = ctx.fiber.signal;
    const mounted = new Map<ScopeAddress, MountedScope>();
    let settings: Scopes = {};
    let watched = new Set<ScopeAddress>();
    let dirty = false;
    let refreshing: Promise<void> | undefined;

    function ancestry(address: ScopeAddress, watch?: Set<ScopeAddress>) {
      const bindings = new Map<ScopeAddress, ScopeBinding>();
      let current: ScopeAddress | undefined = address;
      while (current) {
        if (bindings.has(current))
          throw new DomainError('invalid_input', 'Cyclic scope ancestry: ' + current);
        watch?.add(current);
        const at = current.indexOf(':');
        const resolve: ScopeResolver | undefined = root.get(sourcePrefix + current.slice(0, at));
        const binding: ScopeBinding | undefined = resolve?.(current.slice(at + 1));
        if (!binding) break;
        bindings.set(current, binding);
        current = binding.parent;
      }
      return { bindings, missing: current };
    }

    async function reconcile() {
      const desired = new Map<ScopeAddress, MountedScope>();
      watched = new Set();
      for (const id of Object.keys(settings) as ScopeAddress[]) {
        const { bindings, missing } = ancestry(id, watched);
        if (missing && hasComposition(settings[missing])) continue;
        let parent = owner;
        for (const [address, { key }] of [...bindings].reverse()) {
          const scope = settings[address];
          if (!hasComposition(scope)) continue;
          let candidate = desired.get(address);
          if (!candidate) {
            const previous = mounted.get(address);
            const isolate = [...new Set(scope.isolate)].sort();
            const context =
              previous?.key === key &&
              previous.parent === parent &&
              previous.isolate.length === isolate.length &&
              previous.isolate.every((name, index) => name === isolate[index])
                ? previous.context
                : tagScope(
                    isolate.reduce((current, name) => current.isolate(name), parent.extend()),
                    key,
                  );
            candidate = { key, parent, context, isolate, settings: scope };
            desired.set(address, candidate);
          }
          parent = candidate.context;
        }
      }
      const removed: Promise<void>[] = [];
      for (const [address, current] of mounted) {
        if (desired.get(address)?.context === current.context) continue;
        mounted.delete(address);
        removed.push(loader.dropGroup(address));
      }
      await Promise.all(removed);
      for (const [address, next] of desired) {
        if (lifetime.aborted) return;
        if (mounted.get(address)?.settings === next.settings) continue;
        const entries = scopeEntries(address, next.settings);
        mounted.set(address, next);
        await loader.setGroup(address, next.context, entries);
      }
    }

    function refresh(): Promise<void> {
      dirty = true;
      if (refreshing) return refreshing;
      refreshing = Promise.resolve().then(() =>
        runProfileLifecycle(loader, async () => {
          try {
            while (dirty && !lifetime.aborted) {
              dirty = false;
              await reconcile();
            }
          } finally {
            refreshing = undefined;
          }
        }),
      );
      return refreshing;
    }

    function notify(): Promise<void> | undefined {
      dirty = true;
      // The Profile reconciles resource changes after its root entries settle.
      if (loader.reconciling || lifetime.aborted) return;
      return refresh();
    }

    function refreshInBackground() {
      void notify()?.catch((error) => ctx.logger.error(error));
    }

    function canWait(caller: Context) {
      return (
        !caller.fiber.signal.aborted &&
        caller.fiber.state === FiberState.ACTIVE &&
        !inProfileLifecycle(loader)
      );
    }

    ctx.on('profile/configure-scopes', (next) => {
      settings = next;
      return refresh();
    });
    ctx.on('profile/graph-settled', () => {
      if (dirty) refreshInBackground();
    });
    ctx.on('internal/service', (name) => {
      if (name.startsWith(sourcePrefix) && Object.keys(settings).length) refreshInBackground();
    });
    ctx.effect(
      () => () =>
        runProfileLifecycle(loader, async () => {
          // A refresh can still be settling its last group. Drop the final groups after it unwinds.
          try {
            await refreshing;
          } finally {
            await Promise.all([...mounted.keys()].map((address) => loader.dropGroup(address)));
            mounted.clear();
          }
        }),
    );

    const scopes: ProfileScopes = Service.track({
      register(owner, namespace, resolve) {
        return owner.provide(sourcePrefix + namespace, resolve);
      },
      async changed(address) {
        if (!watched.has(address)) return;
        const work = notify();
        if (!work) return;
        if (canWait(Service.caller(this))) await work;
        else void work.catch((error) => ctx.logger.error(error));
      },
      async prepare(address, signal) {
        const caller = Service.caller(this);
        const active = caller.fiber.signal;
        const waitSignal = signal ? AbortSignal.any([signal, active]) : active;
        waitSignal.throwIfAborted();
        if (refreshing) {
          if (!canWait(caller))
            throw new DomainError(
              'conflict',
              'A plugin lifecycle callback cannot wait for scope composition',
            );
          await waitFor(refreshing, waitSignal);
        }
        this.context(address);
      },
      context(address) {
        if (!address) return root;
        const { bindings, missing } = ancestry(address);
        const binding = bindings.get(address);
        if (!binding || (missing && hasComposition(settings[missing])))
          throw new DomainError('not_found', 'Plugin scope not found: ' + (missing ?? address));
        let current = owner;
        for (const ancestor of [...bindings.keys()].reverse()) {
          const scope = settings[ancestor];
          if (!hasComposition(scope)) continue;
          const group = mounted.get(ancestor);
          if (!group) throw new DomainError('unavailable', 'Plugin scope is not prepared: ' + ancestor);
          current = group.context;
        }
        return tagScope(root.extend({ [Context.isolate]: current[Context.isolate] }), binding.key);
      },
      address(address) {
        return [...ancestry(address).bindings.keys()].reverse();
      },
    });
    owner.provide('harnessProfileScopes', scopes);
  },
} satisfies Plugin.Object;
