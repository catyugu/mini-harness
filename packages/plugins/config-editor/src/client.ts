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
type SaveState = { kind: 'saving' } | { kind: 'saved' } | { kind: 'failed'; error: unknown };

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
export class SettingsFormModel<T, K extends keyof T & string> {
  private readonly specs: Map<K, SettingsFieldSpec<K> & { onChange(text: string): void; onReset(): void }>;
  private readonly readers = new Set<() => void>();
  private draft: { baseline: ConfigSnapshotView<T>; fields: Map<K, FieldDraft> } | undefined;
  private saveState: SaveState | undefined;
  private snapshot;

  constructor(
    private readonly source: ConfigForm<T>,
    specs: readonly SettingsFieldSpec<K>[],
    private readonly signal: AbortSignal,
  ) {
    this.specs = new Map(
      specs.map((spec) => [
        spec.field,
        {
          ...spec,
          onChange: (text: string) => this.stage(spec.field, text),
          onReset: () => this.stage(spec.field),
        },
      ]),
    );
    this.snapshot = this.read();
    if (!signal.aborted) {
      const unsubscribe = source.subscribe(() => this.publish());
      signal.addEventListener(
        'abort',
        () => {
          unsubscribe();
          this.readers.clear();
          this.discard();
        },
        { once: true },
      );
    }
  }

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    if (this.signal.aborted) return () => {};
    const reader = () => listener();
    this.readers.add(reader);
    return () => {
      if (this.readers.delete(reader) && !this.readers.size) this.discard();
    };
  };

  readonly actions = {
    number: (field: K, { minimum: min, maximum: max }: { minimum: number; maximum: number }) => {
      const { text: value, overridden, invalid } = this.snapshot.fields[field];
      const { onChange, onReset } = this.specs.get(field)!;
      return {
        name: field,
        type: 'number' as const,
        min,
        max,
        value,
        overridden,
        invalid,
        onChange,
        onReset,
      };
    },
    edit: (field: K, text: string) => this.stage(field, text),
    resetField: (field: K) => this.stage(field),
    save: () => this.save(false),
    restore: () => this.save(true),
  };

  private discard() {
    if (!this.draft && !this.saveState) return;
    this.draft = undefined;
    this.saveState = undefined;
    this.publish();
  }

  private stage(field: K, text?: string) {
    const accepted = this.source.getSnapshot();
    if (this.saveState?.kind === 'saving' || !accepted.editable || this.signal.aborted) return;
    const spec = this.specs.get(field);
    if (!spec) throw new Error('Unknown settings field: ' + field);
    const previous = this.draft?.fields.get(field);
    if (previous ? previous.text === text : spec.format(accepted.config[field]) === text) return;
    const { baseline, fields } = (this.draft ??= { baseline: accepted, fields: new Map() });
    const value = baseline.config[field];
    const write =
      text === undefined ? { kind: 'clear' as const } : (spec.parse(text) ?? { kind: 'invalid' as const });
    const unchanged =
      write.kind === 'set'
        ? deepEqual(write.value, value, true)
        : write.kind === 'clear' && !Object.hasOwn(baseline.override ?? {}, field);
    if (text === spec.format(value) || (text === undefined && unchanged)) fields.delete(field);
    else fields.set(field, { text, write: unchanged ? undefined : write });
    if (!fields.size) this.draft = undefined;
    this.saveState = undefined;
    this.publish();
  }

  private read() {
    const accepted = this.source.getSnapshot();
    let dirty = false,
      invalid = false;
    const fields: Record<K, SettingsFieldState> = Object.create(null);
    for (const [field, spec] of this.specs) {
      const edit = this.draft?.fields.get(field);
      const write = edit?.write;
      const bad = write?.kind === 'invalid';
      fields[field] = {
        text: edit
          ? (edit.text ?? spec.format(this.draft?.baseline.inherited?.[field]))
          : spec.format(accepted.config[field]),
        overridden: write ? write.kind === 'set' : Object.hasOwn(accepted.override ?? {}, field),
        invalid: bad,
      };
      dirty ||= !!write;
      invalid ||= bad;
    }
    const view: Readonly<typeof fields> = fields;
    return {
      fields: view,
      writable: accepted.editable,
      dirty,
      invalid,
      saving: this.saveState?.kind === 'saving',
      saved: this.saveState?.kind === 'saved',
      reason: accepted.reason,
      error: this.saveState?.kind === 'failed' ? this.saveState.error : undefined,
    };
  }

  private async save(restore: boolean) {
    const state = this.snapshot;
    if (state.saving || !state.writable || (!restore && (!state.dirty || state.invalid))) return;
    const draft = this.draft;
    const baseline = draft?.baseline ?? this.source.getSnapshot();
    if (!baseline.editable) return;
    const operation: SaveState = { kind: 'saving' };
    this.saveState = operation;
    this.publish();
    if (this.saveState !== operation) return;
    let outcome: SaveState = { kind: 'saved' };
    try {
      if (restore) await this.source.restore(baseline.version);
      else {
        const next = { ...baseline.override };
        for (const [field, { write }] of draft?.fields ?? []) {
          if (write?.kind === 'set') next[field] = write.value;
          else if (write?.kind === 'clear') delete next[field];
        }
        await this.source.save(next as Partial<T>, baseline.version);
      }
    } catch (error) {
      outcome = { kind: 'failed', error };
    }
    if (this.saveState !== operation) return;
    if (outcome.kind === 'saved') this.draft = undefined;
    this.saveState = outcome;
    this.publish();
  }

  private publish() {
    this.snapshot = this.read();
    for (const reader of this.readers) {
      try {
        reader();
      } catch (error) {
        console.error(error);
      }
    }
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
  let activation: { sync(): void; submit: typeof submit } | undefined;
  const submit = (version: string, config: Partial<Static<S>> | null): Promise<typeof snapshot> =>
    activation?.submit(version, config) ?? refuse();
  ctx.effect(() =>
    source.subscribe(() => {
      const current = source.getSnapshot();
      if (!current || !Check(schema, current.config)) return disable({ code: 'owner_unavailable' });
      disable({ code: activation ? 'loading_config' : 'unavailable' }, current.config);
      activation?.sync();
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
    function sync() {
      pending ??= reconcile()
        .catch((error: unknown) => {
          if (signal.aborted) return;
          disable(
            error instanceof RemoteError
              ? { code: error.code, detail: error.detail }
              : { code: 'unavailable', detail: String(error) },
          );
        })
        .finally(() => {
          pending = undefined;
        });
    }
    async function write(version: string, config: Partial<Static<S>> | null) {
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
          if (!signal.aborted && snapshot.reason?.code === 'loading_config') sync();
        }
      }
    }
    activation = { sync, submit: write };
    owner.effect(() => () => {
      activation = undefined;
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
