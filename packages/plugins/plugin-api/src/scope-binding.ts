import {
  Context,
  FiberState,
  Service,
  type EntryComposition,
  type EntryOptions,
  type Plugin,
} from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import { waitFor } from '@mini-harness/platform/wait';
import type { ProfileScopes, ScopeAddress, ScopeBinding, ScopeResolver } from './configuration.ts';
import {
  inProfileLifecycle,
  runProfileLifecycle,
  isScopeAddress,
} from '@mini-harness/cordis-include/profile';
import { applicationResources, tagScope } from './scopes.ts';
import { scopeEntryPath } from './entry-address.ts';

const sourcePrefix = 'scope-source:';

function hasComposition(scope: EntryOptions | undefined): scope is EntryOptions {
  return !!scope && !scope.disabled && (!!scope.entries?.length || !!scope.isolate?.length);
}

export default {
  inject: ['harnessLoader'],
  apply(ctx) {
    const root = ctx[Context.root];
    const owner = applicationResources(ctx);
    const loader = ctx.harnessLoader;
    const lifetime = ctx.fiber.signal;
    const id = ctx.fiber.entry!.options.id;
    const prefix = id + '/';
    let settings = new Map<ScopeAddress, EntryOptions>();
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

    async function refresh(composition: EntryComposition) {
      while (dirty && !lifetime.aborted) {
        dirty = false;
        watched = new Set();
        const roots: EntryOptions[] = [];
        const groups = new Map<ScopeAddress, EntryOptions[]>();
        for (const id of settings.keys()) {
          const { bindings, missing } = ancestry(id, watched);
          if (missing && hasComposition(settings.get(missing))) continue;
          let children = roots;
          for (const [address, { key }] of [...bindings].reverse()) {
            const scope = settings.get(address);
            if (!hasComposition(scope)) continue;
            let entries = groups.get(address);
            if (!entries) {
              entries = [...(scope.entries ?? [])];
              children.push({
                ...scope,
                placement: {
                  key,
                  extend: (parent) => tagScope(parent.extend({ [scopeEntryPath]: scope.id }), key),
                },
                entries,
              });
              groups.set(address, entries);
            }
            children = entries;
          }
        }
        await composition.children(owner, roots);
      }
    }

    function track(work: Promise<void>) {
      const tracked = work.finally(() => {
        if (refreshing === tracked) refreshing = undefined;
      });
      return (refreshing = tracked);
    }

    function notify(): Promise<void> | undefined {
      dirty = true;
      if (loader.reconciling || lifetime.aborted) return;
      return (
        refreshing ??
        track(loader.run((composition) => runProfileLifecycle(loader, () => refresh(composition))))
      );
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

    loader.compose(owner, (entries, composition) => {
      const next = new Map<ScopeAddress, EntryOptions>();
      for (const entry of entries) {
        const address = entry.id.slice(prefix.length);
        if (!isScopeAddress(address) || entry.module !== 'cordis:group')
          throw new DomainError('invalid_input', 'Scope binding requires a named Cordis group: ' + entry.id);
        next.set(address, entry);
      }
      settings = next;
      dirty = true;
      return track(runProfileLifecycle(loader, () => refresh(composition)));
    });
    ctx.on('loader/settled', () => {
      if (dirty) refreshInBackground();
    });
    ctx.on('internal/service', (name) => {
      if (name.startsWith(sourcePrefix) && settings.size) refreshInBackground();
    });
    async function waitForComposition(signal: AbortSignal) {
      while (dirty || refreshing) await waitFor(refreshing ?? loader.idle(), signal);
    }

    const scopes: ProfileScopes = Service.track({
      register(owner, namespace, resolve) {
        return owner.provide(sourcePrefix + namespace, resolve);
      },
      async changed(address) {
        if (!watched.has(address)) return;
        const work = notify();
        const caller = Service.caller(this);
        if (canWait(caller)) await waitForComposition(AbortSignal.any([caller.fiber.signal, lifetime]));
        else void work?.catch((error) => ctx.logger.error(error));
      },
      async prepare(address, signal) {
        const caller = Service.caller(this);
        const waitSignal = AbortSignal.any([caller.fiber.signal, lifetime, ...(signal ? [signal] : [])]);
        waitSignal.throwIfAborted();
        if (dirty || refreshing) {
          if (!canWait(caller))
            throw new DomainError(
              'conflict',
              'A plugin lifecycle callback cannot wait for scope composition',
            );
          await waitForComposition(waitSignal);
        }
        this.context(address);
      },
      context(address) {
        if (!address) return root;
        const { bindings, missing } = ancestry(address);
        const binding = bindings.get(address);
        if (!binding || (missing && hasComposition(settings.get(missing))))
          throw new DomainError('not_found', 'Plugin scope not found: ' + (missing ?? address));
        let current = owner;
        for (const ancestor of [...bindings.keys()].reverse()) {
          const scope = settings.get(ancestor);
          if (!hasComposition(scope)) continue;
          const group = loader.get(prefix + ancestor)?.fiber;
          if (!group) throw new DomainError('unavailable', 'Plugin scope is not prepared: ' + ancestor);
          current = group.ctx;
        }
        return tagScope(root.extend({ [Context.isolate]: current[Context.isolate] }), binding.key);
      },
      address(address) {
        return [...ancestry(address).bindings.keys()].reverse();
      },
      async forget(keys, signal) {
        const caller = Service.caller(this);
        type Edit = { id: string; remove?: true; entries?: Edit[] };
        if (keys.length) {
          let entries: Edit[] = keys.map((id) => ({ id, remove: true }));
          for (const parent of id.split('/').reverse()) entries = [{ id: parent, entries }];
          await caller.harnessProfile.update({ plugins: entries }, signal);
        }
        ctx.emit('profile/scopes-forgotten', keys);
      },
    });
    owner.provide('harnessProfileScopes', scopes);
  },
} satisfies Plugin.Object;
