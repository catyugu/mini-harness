import type { BrowserConfigSource } from '@mini-harness/browser-profile/client';
import type { Context } from '@mini-harness/cordis';
import { deepEqual } from '@mini-harness/cosmokit';
import { Type, type Static, type TObject } from 'typebox';
import { Check } from 'typebox/value';
import { pluginEntryFiber } from '@mini-harness/cordis-loader';
import type { ConfigSnapshot, ConfigTarget } from './shared.ts';
import { configurationRemote } from './shared.ts';
import { RemoteError } from '@mini-harness/transport/client';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime';

export function browserPluginId(ctx: Context) {
  return pluginEntryFiber(ctx).entry!.options.id;
}

export type ConfigSnapshotView<T> = Omit<ConfigSnapshot, 'config' | 'inherited' | 'version' | 'editable'> & {
  readonly config: Readonly<T>;
  readonly inherited: Readonly<T> | null;
} & ({ editable: false; version: string | null } | { editable: true; version: string });
export interface ConfigForm<T> extends Observable<ConfigSnapshotView<T>> {
  readonly id: string;
  save(config: Partial<T>, version: string): Promise<ConfigSnapshotView<T>>;
  restore(version: string): Promise<ConfigSnapshotView<T>>;
}

type SettingsFieldWrite = { kind: 'set'; value: unknown } | { kind: 'clear' };
type FieldDraft = { text: string | undefined; write: SettingsFieldWrite | { kind: 'invalid' } | undefined };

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

interface SettingsFormState<K extends string = string> {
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
  private readonly staged = new Map<K, FieldDraft>();
  private readonly notifications: ReturnType<typeof createNotifier>;
  private readonly readers = new Set<() => void>();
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
    this.readers.add(unsubscribe);
    const release = () => {
      if (!this.readers.delete(unsubscribe)) return;
      unsubscribe();
      this.signal.removeEventListener('abort', release);
      if (!this.readers.size) this.actions.discard();
    };
    this.signal.addEventListener('abort', release, { once: true });
    return release;
  };

  readonly actions = {
    edit: (field: K, text: string) => this.stage(field, text),
    resetField: (field: K) => this.stage(field),
    save: () => this.save(false),
    restore: () => this.save(true),
    discard: () => {
      // Another settings surface can still be reading this registration-owned draft.
      if (this.readers.size) return;
      if (!this.staged.size && !this.operation && !this.error && !this.saved) return;
      this.staged.clear();
      this.baseline = undefined;
      this.operation = undefined;
      this.error = undefined;
      this.saved = false;
      this.publish();
    },
  };

  private stage(field: K, text?: string) {
    const accepted = this.source.getSnapshot();
    if (this.operation || !accepted.editable || this.signal.aborted) return;
    const spec = this.specs.get(field);
    if (!spec) throw new Error('Unknown settings field: ' + field);
    const previous = this.staged.get(field);
    if (previous ? previous.text === text : spec.format(accepted.config[field]) === text) return;
    const baseline = (this.baseline ??= accepted);
    const value = baseline.config[field];
    const write =
      text === undefined ? { kind: 'clear' as const } : (spec.parse(text) ?? { kind: 'invalid' as const });
    const unchanged =
      write.kind === 'set'
        ? deepEqual(write.value, value, true)
        : write.kind === 'clear' && !Object.hasOwn(baseline.override ?? {}, field);
    if (text === spec.format(value) || (text === undefined && unchanged)) this.staged.delete(field);
    else this.staged.set(field, { text, write: unchanged ? undefined : write });
    if (!this.staged.size) this.baseline = undefined;
    this.error = undefined;
    this.saved = false;
    this.publish();
  }

  private read(): SettingsFormState<K> {
    const accepted = this.source.getSnapshot();
    let dirty = false,
      invalid = false;
    const fields: Record<K, SettingsFieldState> = Object.create(null);
    for (const [field, spec] of this.specs) {
      const edit = this.staged.get(field);
      const write = edit?.write;
      const bad = write?.kind === 'invalid';
      fields[field] = {
        text: edit
          ? (edit.text ?? spec.format(this.baseline?.inherited?.[field]))
          : spec.format(accepted.config[field]),
        overridden: write ? write.kind === 'set' : Object.hasOwn(accepted.override ?? {}, field),
        invalid: bad,
      };
      dirty ||= !!write;
      invalid ||= bad;
    }
    return {
      fields,
      writable: accepted.editable,
      dirty,
      invalid,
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
    if (!baseline.editable) return;
    const operation = {};
    this.operation = operation;
    this.error = undefined;
    this.saved = false;
    this.publish();
    try {
      if (restore) await this.source.restore(baseline.version);
      else {
        const next = { ...baseline.override };
        for (const [field, { write }] of this.staged) {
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

/** The Entry identity is explicit; schema validation is the only source of the consumer type. */
export function clientConfig<S extends TObject>(
  ctx: Context,
  schema: S,
  id = browserPluginId(ctx),
  target: ConfigTarget = 'profile',
): ConfigForm<Static<S>> {
  const editableSchema = Type.Partial(schema);
  const source: BrowserConfigSource = ctx.miniConfig.resolve(id);
  const { subscribe, notify } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const initial = source.getSnapshot();
  if (!initial || !Check(schema, initial.config)) throw new RemoteError('owner_unavailable', id, 404);
  let snapshot: ConfigSnapshotView<Static<S>> = {
    config: initial.config,
    inherited: null,
    override: null,
    version: initial.target === target ? initial.version : null,
    editable: false,
    reason: { code: 'loading_config' },
  };
  const publish = (next: typeof snapshot) => {
    snapshot = next;
    notify();
  };
  const disable = (reason: NonNullable<ConfigSnapshot['reason']>, config = snapshot.config) =>
    publish({ ...snapshot, config, editable: false, reason });
  const refuse = () => {
    throw new RemoteError(snapshot.reason?.code ?? 'readonly', snapshot.reason?.detail ?? '', 409);
  };
  let submit: (version: string, config: Partial<Static<S>> | null) => Promise<typeof snapshot> = refuse;
  let sync: (() => void) | undefined;
  ctx.effect(() =>
    source.subscribe(() => {
      const current = source.getSnapshot();
      if (!current || !Check(schema, current.config)) return disable({ code: 'owner_unavailable' });
      disable({ code: sync ? 'loading_config' : 'unavailable' }, current.config);
      sync?.();
    }),
  );
  ctx.inject({ 'remote.configuration': configurationRemote }, (owner) => {
    const remote = owner['remote.configuration'];
    const signal = owner.fiber.signal;
    const read = () => remote.read({ id, target });
    let pending: Promise<unknown> | undefined;
    function checked(value: ConfigSnapshot) {
      signal.throwIfAborted();
      if (!Check(schema, value.config) || (value.inherited !== null && !Check(schema, value.inherited)))
        throw new RemoteError('invalid_response', 'Invalid configuration: ' + id, 500);
      return { ...value, config: value.config, inherited: value.inherited };
    }
    async function reconcile(request?: Promise<ConfigSnapshot>) {
      let observed = source.getSnapshot();
      const accepted = checked(await (request ?? read()));
      let value = accepted;
      // A different target's version is not a token for this write. Its public
      // source must remain stable across the read, with the same effective value.
      const matches = () =>
        observed &&
        observed === source.getSnapshot() &&
        (observed.target !== target || observed.version === value.version) &&
        deepEqual(observed.config, value.config, true);
      if (request || !matches()) {
        await ctx.miniBrowserProfile.refresh();
        signal.throwIfAborted();
        if (!matches()) {
          observed = source.getSnapshot();
          value = checked(await read());
          if (!source.getSnapshot()) throw new RemoteError('owner_unavailable', id, 404);
          if (!matches()) throw new RemoteError('conflict', 'Configuration is out of sync: ' + id, 409);
        }
      }
      publish(value);
      return accepted;
    }
    const failed = (error: unknown) => {
      if (signal.aborted) return;
      if (error instanceof RemoteError) disable({ code: error.code, detail: error.detail });
      else disable({ code: 'unavailable', detail: String(error) });
    };
    sync = () => {
      pending ??= reconcile()
        .catch(failed)
        .finally(() => {
          pending = undefined;
        });
    };
    submit = async (version, config) => {
      if (pending) await pending;
      signal.throwIfAborted();
      if (!snapshot.editable) refuse();
      const address = { id, target, version };
      const request = config === null ? remote.restore(address) : remote.write({ ...address, config });
      const writing = (pending = reconcile(request));
      try {
        return await writing;
      } finally {
        if (pending === writing) {
          pending = undefined;
          if (!signal.aborted && snapshot.reason?.code === 'loading_config') sync?.();
        }
      }
    };
    owner.effect(() => () => {
      sync = undefined;
      submit = refuse;
      disable({ code: 'unavailable' });
    });
    sync();
  });
  return {
    id,
    getSnapshot: () => snapshot,
    subscribe,
    async save(config, version) {
      if (!Check(editableSchema, config))
        throw new RemoteError('invalid_input', 'Invalid configuration: ' + id, 400);
      return submit(version, config);
    },
    restore: async (version) => submit(version, null),
  };
}
