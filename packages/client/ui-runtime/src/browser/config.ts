import type { Context } from 'mini-harness/cordis';
import { Type, type Static, type TObject } from 'typebox';
import { Check } from 'typebox/value';
import { pluginEntryFiber } from '@mini-harness/plugin-api/plugin-configuration';
import type { PublicPluginConfig } from '@mini-harness/transport/client-bootstrap';
import type { ConfigSnapshot, ConfigTarget } from '@mini-harness/transport/configuration';
import { readConfig, writeConfig, restoreConfig } from '@mini-harness/transport/configuration';
import { remoteCall } from './remote.ts';
import { RemoteError } from './http.ts';
import type { Observable } from './observable.ts';

export function browserPluginId(ctx: Context) {
  return pluginEntryFiber(ctx).entry!.options.id;
}

export interface ConfigSnapshotView<T> extends Omit<ConfigSnapshot, 'config' | 'inherited'> {
  readonly config: Readonly<T>;
  readonly inherited: Readonly<T> | null;
}
export interface ConfigForm<T> extends Observable<ConfigSnapshotView<T>> {
  readonly id: string;
  load(): Promise<void>;
  save(config: Partial<T>, version: string): Promise<ConfigSnapshotView<T>>;
  restore(version: string): Promise<ConfigSnapshotView<T>>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    /** Read-only projection of active Host Entries, independent of their Client modules. */
    miniConfig: {
      resolve(id: string): Observable<PublicPluginConfig | undefined>;
    };
  }
}

/** The Entry identity is explicit; schema validation is the only source of the consumer type. */
export function clientConfig<S extends TObject>(
  ctx: Context,
  schema: S,
  id = browserPluginId(ctx),
  target: ConfigTarget = 'profile',
): ConfigForm<Static<S>> {
  const editableSchema = Type.Partial(schema);
  const source = ctx.miniConfig.resolve(id);
  const listeners = new Set<() => void>();
  const initial = source.getSnapshot();
  if (!initial || !Check(schema, initial.config)) throw new RemoteError('owner_unavailable', id, 404);
  let snapshot: ConfigSnapshotView<Static<S>> = {
    config: initial.config,
    inherited: null,
    override: null,
    version: initial.version,
    editable: false,
    reason: { code: 'loading_config' },
  };
  let loading: Promise<void> | undefined;
  const notify = () => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  };
  const accept = (value: ConfigSnapshot): ConfigSnapshotView<Static<S>> => {
    if (!Check(schema, value.config))
      throw new RemoteError('invalid_response', 'Invalid configuration: ' + id, 500);
    if (value.inherited !== null && !Check(schema, value.inherited))
      throw new RemoteError('invalid_response', 'Invalid inherited configuration: ' + id, 500);
    const current = source.getSnapshot();
    if (!current || !Check(schema, current.config)) throw new RemoteError('owner_unavailable', id, 404);
    const accepted = { ...value, config: value.config, inherited: value.inherited };
    if (value.version === current.version) {
      snapshot = { ...accepted, config: current.config };
      notify();
    }
    return accepted;
  };
  const load = () => {
    loading ??= (async () => {
      for (;;) {
        ctx.fiber.signal.throwIfAborted();
        const value = await remoteCall(ctx, readConfig, { id, target });
        if (source.getSnapshot()?.version !== value.version) await ctx.miniBrowserProfile.refresh();
        if (!source.getSnapshot()) throw new RemoteError('owner_unavailable', id, 404);
        if (source.getSnapshot()?.version !== value.version) continue;
        accept(value);
        return;
      }
    })().finally(() => {
      loading = undefined;
    });
    return loading;
  };
  const failed = (error: unknown) => {
    if (ctx.fiber.signal.aborted) return;
    const detail = error instanceof Error ? error.message : String(error);
    const reason =
      error instanceof RemoteError
        ? { code: error.code, detail: error.detail }
        : { code: 'unavailable', detail };
    snapshot = { ...snapshot, editable: false, reason };
    notify();
  };
  ctx.effect(() =>
    source.subscribe(() => {
      const current = source.getSnapshot();
      if (!current || !Check(schema, current.config)) {
        snapshot = { ...snapshot, editable: false, reason: { code: 'owner_unavailable' } };
        notify();
        return;
      }
      if (
        snapshot.version === current.version &&
        JSON.stringify(snapshot.config) === JSON.stringify(current.config)
      )
        return;
      snapshot = {
        ...snapshot,
        config: current.config,
        version: current.version,
        editable: false,
        reason: { code: 'loading_config' },
      };
      notify();
      void load().catch(failed);
    }),
  );
  ctx.effect(() => () => {
    listeners.clear();
  });
  void load().catch(failed);
  return {
    id,
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load,
    async save(config, version) {
      if (!Check(editableSchema, config))
        throw new RemoteError('invalid_input', 'Invalid configuration: ' + id, 400);
      await loading;
      if (!snapshot.editable)
        throw new RemoteError(snapshot.reason?.code ?? 'readonly', snapshot.reason?.detail ?? '', 409);
      const accepted = await remoteCall(ctx, writeConfig, { id, target, version, config });
      await ctx.miniBrowserProfile.refresh();
      return accept(accepted);
    },
    async restore(version) {
      await loading;
      if (!snapshot.editable)
        throw new RemoteError(snapshot.reason?.code ?? 'readonly', snapshot.reason?.detail ?? '', 409);
      const accepted = await remoteCall(ctx, restoreConfig, { id, target, version });
      await ctx.miniBrowserProfile.refresh();
      return accept(accepted);
    },
  };
}
