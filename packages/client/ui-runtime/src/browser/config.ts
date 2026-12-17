import type { Context } from '@mini-harness/cordis';
import { deepEqual } from '@mini-harness/cosmokit';
import { Type, type Static, type TObject } from 'typebox';
import { Check } from 'typebox/value';
import { pluginEntryFiber } from '@mini-harness/cordis-loader';
import type { PublicPluginConfig } from '@mini-harness/browser-profile/shared';
import type { ConfigSnapshot, ConfigTarget } from '@mini-harness/plugin-configuration/shared';
import { configurationRemote } from '@mini-harness/plugin-configuration/shared';
import { RemoteError } from '@mini-harness/transport/client';
import { createNotifier, type Observable } from './observable.ts';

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

export type SettingsFieldWrite = { kind: 'set'; value: unknown } | { kind: 'clear' };

export interface SettingsFieldSpec<K extends string = string> {
  field: K;
  format(value: unknown): string;
  parse(text: string): SettingsFieldWrite | undefined;
}

export interface SettingsFieldState {
  text: string;
  overridden: boolean;
  invalid: boolean;
}

export interface SettingsFormState<K extends string = string> {
  fields: Readonly<Record<K, SettingsFieldState>>;
  writable: boolean;
  dirty: boolean;
  invalid: boolean;
  saving: boolean;
  saved: boolean;
  reason: unknown;
  error: unknown;
}

export function settingsNumberField<K extends string>(field: K): SettingsFieldSpec<K> {
  return {
    field,
    format: (value) => (typeof value === 'number' ? String(value) : ''),
    parse: (text) => {
      if (!text.trim()) return { kind: 'clear' };
      const value = Number(text);
      return Number.isFinite(value) ? { kind: 'set', value } : undefined;
    },
  };
}

export function settingsTextField<K extends string>(field: K): SettingsFieldSpec<K> {
  return {
    field,
    format: (value) => (typeof value === 'string' ? value : ''),
    parse: (text) => (text.trim() ? { kind: 'set', value: text.trim() } : { kind: 'clear' }),
  };
}

/** One plugin form stages field text over the accepted document; only save writes. */
export class SettingsFormModel<T, K extends keyof T & string> implements Observable<SettingsFormState<K>> {
  private readonly specs: Map<K, SettingsFieldSpec<K>>;
  private readonly staged = new Map<K, { text: string; clear: boolean }>();
  private readonly notifications: ReturnType<typeof createNotifier>;
  private readers = 0;
  private baseline: ConfigSnapshotView<T> | undefined;
  private operation: object | undefined;
  private saved = false;
  private error: unknown;
  private snapshot: SettingsFormState<K>;

  constructor(
    private readonly source: ConfigForm<T>,
    specs: readonly SettingsFieldSpec<K>[],
    private readonly signal: AbortSignal,
  ) {
    this.specs = new Map(specs.map((spec) => [spec.field, spec]));
    this.notifications = createNotifier(signal);
    this.snapshot = this.read();
    if (!signal.aborted) {
      const unsubscribe = source.subscribe(() => this.publish());
      signal.addEventListener('abort', unsubscribe, { once: true });
    }
  }

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    if (this.signal.aborted) return () => {};
    const unsubscribe = this.notifications.subscribe(listener);
    this.readers += 1;
    let active = true;
    const release = () => {
      if (!active) return;
      active = false;
      unsubscribe();
      this.signal.removeEventListener('abort', release);
      this.readers -= 1;
      if (!this.readers) this.actions.discard();
    };
    this.signal.addEventListener('abort', release, { once: true });
    return release;
  };

  readonly actions = {
    edit: (field: K, text: string) => this.stage(field, { text, clear: false }),
    resetField: (field: K) =>
      this.stage(field, {
        text: this.spec(field).format(this.source.getSnapshot().inherited?.[field]),
        clear: true,
      }),
    save: () => this.save(false),
    restore: () => this.save(true),
    discard: () => {
      // Another settings surface can still be reading this registration-owned draft.
      if (this.readers) return;
      if (!this.staged.size && !this.operation && !this.error && !this.saved) return;
      this.staged.clear();
      this.baseline = undefined;
      this.operation = undefined;
      this.error = undefined;
      this.saved = false;
      this.publish();
    },
  };

  private stage(field: K, edit: { text: string; clear: boolean }) {
    if (this.operation || !this.source.getSnapshot().editable) return;
    this.spec(field);
    this.baseline ??= this.source.getSnapshot();
    this.staged.set(field, edit);
    this.error = undefined;
    this.saved = false;
    this.publish();
  }

  private spec(field: K) {
    const spec = this.specs.get(field);
    if (!spec) throw new Error('Unknown settings field: ' + field);
    return spec;
  }

  private read(): SettingsFormState<K> {
    const accepted = this.source.getSnapshot();
    const fields = Object.fromEntries(
      [...this.specs].map(([field, spec]) => {
        const staged = this.staged.get(field);
        const write = staged && (staged.clear ? { kind: 'clear' as const } : spec.parse(staged.text));
        return [
          field,
          {
            text: staged?.text ?? spec.format(accepted.config[field]),
            overridden: staged ? write?.kind === 'set' : Object.hasOwn(accepted.override ?? {}, field),
            invalid: Boolean(staged && !write),
          },
        ];
      }),
    ) as Record<K, SettingsFieldState>;
    return {
      fields,
      writable: accepted.editable,
      dirty: [...this.staged].some(([field, edit]) =>
        edit.clear
          ? Object.hasOwn(this.baseline?.override ?? {}, field)
          : edit.text !== this.spec(field).format(this.baseline?.config[field]),
      ),
      invalid: [...this.specs.keys()].some((field) => fields[field].invalid),
      saving: this.operation !== undefined,
      saved: this.saved,
      reason: accepted.reason,
      error: this.error,
    };
  }

  private async save(restore: boolean) {
    const state = this.snapshot;
    if (this.operation || !state.writable || (!restore && (!state.dirty || state.invalid))) return;
    const baseline = this.baseline ?? this.source.getSnapshot();
    const operation = {};
    this.operation = operation;
    this.error = undefined;
    this.saved = false;
    this.publish();
    try {
      if (restore) await this.source.restore(baseline.version);
      else {
        const next = { ...baseline.override };
        for (const [field, edit] of this.staged) {
          const write = edit.clear ? { kind: 'clear' as const } : this.spec(field).parse(edit.text);
          if (write?.kind === 'set') next[field] = write.value;
          else if (write?.kind === 'clear') delete next[field];
        }
        await this.source.save(next as Partial<T>, baseline.version);
      }
      if (this.operation !== operation) return;
      this.staged.clear();
      this.baseline = undefined;
      this.saved = true;
    } catch (error) {
      if (this.operation === operation) this.error = error;
    } finally {
      if (this.operation === operation) {
        this.operation = undefined;
        this.publish();
      }
    }
  }

  private publish() {
    this.snapshot = this.read();
    this.notifications.notify();
  }
}

declare module '@mini-harness/cordis' {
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
  const { subscribe, notify } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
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
  let remote: Context['remote.configuration'] | undefined;
  const configuration = () => {
    if (!remote) throw new RemoteError('unavailable', 'Configuration service unavailable', 503);
    return remote;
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
        const value = await configuration().read({ id, target });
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
      const unchanged =
        snapshot.version === current.version && deepEqual(snapshot.config, current.config, true);
      if (unchanged && snapshot.reason?.code !== 'owner_unavailable') return;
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
  ctx.inject({ 'remote.configuration': configurationRemote }, (owner) => {
    remote = owner['remote.configuration'];
    void Promise.resolve(loading)
      .catch(() => {})
      .then(load)
      .catch(failed);
    owner.effect(() => () => {
      remote = undefined;
      snapshot = { ...snapshot, editable: false, reason: { code: 'unavailable' } };
      notify();
    });
  });
  void load().catch(failed);
  return {
    id,
    getSnapshot: () => snapshot,
    subscribe,
    load,
    async save(config, version) {
      if (!Check(editableSchema, config))
        throw new RemoteError('invalid_input', 'Invalid configuration: ' + id, 400);
      await loading;
      if (!snapshot.editable)
        throw new RemoteError(snapshot.reason?.code ?? 'readonly', snapshot.reason?.detail ?? '', 409);
      const accepted = await configuration().write({ id, target, version, config });
      await ctx.miniBrowserProfile.refresh();
      return accept(accepted);
    },
    async restore(version) {
      await loading;
      if (!snapshot.editable)
        throw new RemoteError(snapshot.reason?.code ?? 'readonly', snapshot.reason?.detail ?? '', 409);
      const accepted = await configuration().restore({ id, target, version });
      await ctx.miniBrowserProfile.refresh();
      return accept(accepted);
    },
  };
}
