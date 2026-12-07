import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Check } from 'typebox/value';
import { parseDocument, stringify } from 'yaml';
import {
  EntryUpdateError,
  FiberState,
  Service,
  type Context,
  type EntryOptions,
  type Plugin,
} from 'mini-harness/cordis';
import { waitFor } from '@mini-harness/platform/wait';
import { DomainError } from '@mini-harness/platform/errors';
import { writeText } from '@mini-harness/platform/json';
import { resolveModule } from '@mini-harness/platform/modules';
import {
  inProfileLifecycle,
  runProfileLifecycle,
  pluginIdPattern,
  scopeAddressPattern,
  type ProfileConfigurationStore,
  type ProfileConfiguration,
  type ProfileEntry,
} from './profile.ts';

const text = { type: 'string', pattern: '\\S' };
const entryId = { type: 'string', pattern: pluginIdPattern.source };
const serverFields = {
  module: text,
  disabled: { type: 'boolean' },
  live: { type: 'boolean' },
  inject: { type: 'array', items: text },
  isolate: { type: 'array', items: text },
  entries: { type: 'array', items: { $ref: '#/$defs/serverEntry' } },
  config: { type: 'object' },
  remove: { const: true },
};
function entriesSchema(properties: object, id = entryId) {
  return {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: { id, ...properties },
    },
  };
}
const definitions = {
  serverEntry: entriesSchema(serverFields, {
    type: 'string',
    pattern: '^(?:' + pluginIdPattern.source.slice(1, -1) + '|' + scopeAddressPattern.source.slice(1, -1) + ')
  }).items,
};
const compositionFields = {
  plugins: entriesSchema({
    ...serverFields,
    browser: { anyOf: [text, { const: false }] },
    browserFor: entryId,
    required: { type: 'boolean' },
    styles: { type: 'array', items: text },
  }),
};
const compositionSchema = {
  $defs: definitions,
  type: 'object',
  additionalProperties: false,
  properties: compositionFields,
};
export const profileSchema = {
  ...compositionSchema,
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  properties: {
    include: { type: 'array', items: text },
    detached: { type: 'boolean' },
    ...compositionFields,
  },
};

type EntryPatch = Omit<ProfileEntry, 'entries'> & {
  entries?: readonly EntryPatch[];
  remove?: true;
};
type Layer = { include?: string[]; detached?: boolean; plugins?: EntryPatch[] };
type Declaration = { file: string; layer: Layer };

function checkLayer(input: unknown, schema: typeof compositionSchema): Layer {
  if (!Check(schema, input)) throw new DomainError('invalid_input', 'Invalid Profile configuration');
  const layer = input as Layer;
  function checkIds(entries: readonly EntryPatch[] = []) {
    const ids = new Set<string>();
    for (const row of entries) {
      const { id, entries: children } = row;
      if (row.remove && Object.keys(row).length !== 2)
        throw new DomainError('invalid_input', 'A removed entry declares only its ID: ' + id);
      if (ids.has(id)) throw new DomainError('invalid_input', 'Duplicate plugin entry: ' + id);
      ids.add(id);
      checkIds(children);
    }
  }
  checkIds(layer.plugins);
  return layer;
}

function readLayers(file: string, ancestors: readonly string[] = []): Declaration[] {
  const physical = realpathSync(file);
  if (ancestors.includes(physical))
    throw new Error('Cyclic Profile include: ' + [...ancestors, physical].join(' -> '));
  try {
    const yaml = parseDocument(readFileSync(file, 'utf8'), {
      schema: 'core',
      strict: true,
      uniqueKeys: true,
    });
    const issues = [...yaml.errors, ...yaml.warnings];
    if (issues.length) throw new Error(issues.map(({ message }) => message).join('\n'));
    const layer = checkLayer(yaml.toJS({ maxAliasCount: 0 }) ?? {}, profileSchema);
    return [
      ...(layer.include ?? []).flatMap((name) =>
        readLayers(fileURLToPath(resolveModule(name, physical)), [...ancestors, physical]),
      ),
      { file: physical, layer },
    ];
  } catch (error) {
    throw new Error(file + ': ' + (error instanceof Error ? error.message : String(error)), { cause: error });
  }
}

function declared(patch: EntryPatch, file: string): EntryPatch {
  return {
    ...patch,
    ...(patch.module ? { source: file } : {}),
    ...(patch.browser === undefined ? {} : { browserSource: file }),
    ...(patch.styles ? { stylesSource: file } : {}),
    ...(patch.entries ? { entries: patch.entries.map((row) => declared(row, file)) } : {}),
  };
}

function mergeEntries(previous: readonly EntryPatch[], next: readonly EntryPatch[]) {
  const entries = new Map(previous.map((row) => [row.id, row]));
  for (const row of next) {
    if (row.remove) {
      entries.set(row.id, row);
      continue;
    }
    const current = entries.get(row.id);
    const prior = current?.remove ? undefined : current;
    entries.set(row.id, {
      ...prior,
      ...row,
      ...(row.entries ? { entries: mergeEntries(prior?.entries ?? [], row.entries) } : {}),
    });
  }
  return [...entries.values()];
}

/** Keep removal declarations only when they mask a lower layer. */
function compact(entries: readonly EntryPatch[], inherited: readonly EntryPatch[]): EntryPatch[] {
  const base = new Map(inherited.map((row) => [row.id, row]));
  return entries.flatMap((row) => {
    const prior = base.get(row.id);
    if (row.remove) return prior && !prior.remove ? [row] : [];
    return [row.entries ? { ...row, entries: compact(row.entries, prior?.entries ?? []) } : row];
  });
}

function resolved(entries: readonly EntryPatch[]): ProfileEntry[] {
  return entries.flatMap(({ remove, entries, ...entry }) =>
    remove ? [] : [{ ...entry, ...(entries ? { entries: resolved(entries) } : {}) }],
  );
}

function assertNotOverridden(patch: readonly EntryPatch[], overlay: readonly EntryPatch[], prefix = '') {
  const locked = new Map(overlay.map((row) => [row.id, row]));
  for (const row of patch) {
    const prior = locked.get(row.id);
    if (!prior) continue;
    if (
      Object.keys(prior).some((key) => key !== 'id' && key !== 'entries') ||
      Object.keys(row).some((key) => key !== 'id' && key !== 'entries')
    )
      throw new DomainError('conflict', 'CLI patch overrides plugin: ' + prefix + row.id);
    assertNotOverridden(row.entries ?? [], prior.entries ?? [], prefix + row.id + '/');
  }
}

function compose(declarations: readonly Declaration[]): ProfileConfiguration {
  let entries: EntryPatch[] = [];
  let detached: boolean | undefined;
  for (const { layer, file } of declarations) {
    entries = mergeEntries(
      entries,
      (layer.plugins ?? []).map((row) => declared(row, file)),
    );
    if (layer.detached !== undefined) detached = layer.detached;
  }
  const plugins = resolved(entries);
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const browserTargets = new Set<string>();
  for (const plugin of plugins) {
    if (!(plugin.module || plugin.browser))
      throw new DomainError(
        'invalid_input',
        'Profile entry requires a module or a browser entry: ' + plugin.id,
      );
    if (!plugin.module && (plugin.entries || plugin.isolate || plugin.inject))
      throw new DomainError('invalid_input', 'Cordis composition requires a server module: ' + plugin.id);
    if (plugin.required && (!plugin.module || plugin.disabled))
      throw new DomainError(
        'invalid_input',
        'Required plugin must have an enabled server module: ' + plugin.id,
      );
    if (plugin.browserFor) {
      const target = byId.get(plugin.browserFor);
      if (
        !target?.module ||
        target.id === plugin.id ||
        target.browserFor ||
        target.browser ||
        browserTargets.has(target.id)
      )
        throw new DomainError('invalid_input', 'Invalid browser companion target: ' + plugin.browserFor);
      browserTargets.add(target.id);
    }
  }
  const settings = { ...(detached === undefined ? {} : { detached }), plugins };
  serverEntries(settings);
  return settings;
}

function serverEntry(entry: ProfileEntry, prefix = ''): EntryOptions {
  const { id: localId, module, source, disabled, live, inject, config, isolate, entries } = entry;
  const id = prefix + localId;
  if (!module) throw new DomainError('invalid_input', 'Server entry requires a module: ' + id);
  if (module === 'cordis:group') {
    if (config || inject || entry.browser || entry.browserFor || entry.styles)
      throw new DomainError('invalid_input', 'A Cordis group declares child entries and isolation: ' + id);
    return {
      id,
      module,
      disabled,
      isolate,
      entries: (entries ?? []).map((child) => serverEntry(child, id + '/')),
    };
  }
  return {
    id,
    module,
    source,
    disabled,
    live,
    inject,
    config,
    isolate,
    entries: entries?.map((child) => serverEntry(child, id + '/')),
  };
}

function serverEntries(settings: ProfileConfiguration): EntryOptions[] {
  return settings.plugins.filter(({ module }) => module).map((entry) => serverEntry(entry));
}

function checkRequiredEntries(ctx: Context, { plugins }: ProfileConfiguration) {
  for (const { id, required } of plugins) {
    if (!required) continue;
    const entry = ctx.harnessLoader.get(id);
    if (!entry?.active || entry.error !== undefined)
      throw new DomainError(
        'invalid_input',
        'Required plugin ' +
          id +
          ' is inactive' +
          (entry?.error === undefined ? '' : ': ' + String(entry.error)),
        { cause: entry?.error },
      );
  }
}

function exportEntry(entry: ProfileEntry): Record<string, unknown> {
  const { source, browserSource, stylesSource, id, entries, ...rest } = entry;
  const printable = (name: string, from?: string) =>
    name.startsWith('./') || name.startsWith('../') ? fileURLToPath(resolveModule(name, from)) : name;
  return {
    id,
    ...rest,
    ...(rest.module ? { module: printable(rest.module, source) } : {}),
    ...(rest.browser ? { browser: printable(rest.browser, browserSource) } : {}),
    ...(rest.styles ? { styles: rest.styles.map((name) => printable(name, stylesSource)) } : {}),
    ...(entries ? { entries: entries.map(exportEntry) } : {}),
  };
}

export function readProfile(file: string, patches: readonly string[] = [], defaults = false) {
  const layers = readLayers(file);
  return compose(
    defaults ? layers.slice(0, -1) : [...layers, ...patches.flatMap((patch) => readLayers(resolve(patch)))],
  );
}

export function exportProfile(configuration: ProfileConfiguration) {
  return stringify({
    ...configuration,
    plugins: configuration.plugins.map(exportEntry),
  });
}

/** The writable layer owns its declarations. The Loader serializes accepted changes. */
function profileStore(file: string, ctx: Context, patches: readonly string[]) {
  const layers = readLayers(file);
  let user = layers.pop()!;
  const overlays = patches.flatMap((patch) => readLayers(resolve(patch)));
  const inherited = layers.reduce<EntryPatch[]>(
    (entries, { layer }) => mergeEntries(entries, layer.plugins ?? []),
    [],
  );
  const derive = (candidate: Declaration) => compose([...layers, candidate, ...overlays]);
  let accepted = derive(user);
  let closing = false;

  function assertWritable() {
    if (inProfileLifecycle(ctx.harnessLoader))
      throw new DomainError('conflict', 'A plugin cannot wait for its own Profile update');
    if (closing) throw new DomainError('unavailable', 'Profile is closing');
  }

  function change(edit: () => Layer, signal?: AbortSignal) {
    assertWritable();
    const loader = ctx.harnessLoader;
    const operation = loader.run((composition) =>
      runProfileLifecycle(loader, async () => {
        signal?.throwIfAborted();
        const next = { ...user, layer: edit() };
        const candidate = derive(next);
        await composition.children(ctx, serverEntries(candidate), () => {
          checkRequiredEntries(ctx, candidate);
          writeText(user.file, stringify(next.layer));
          user = next;
          accepted = candidate;
        });
        void ctx.parallel('profile/committed').catch((error) => ctx.logger.error(error));
      }),
    );
    return waitFor(operation, signal).catch((error: unknown) => {
      if (
        error instanceof AggregateError &&
        error.errors.length === 1 &&
        error.errors[0] instanceof DomainError
      )
        throw error.errors[0];
      if (error instanceof EntryUpdateError) {
        if (error.cause instanceof DomainError) throw error.cause;
        throw new DomainError('invalid_input', error.message, { cause: error });
      }
      throw error;
    });
  }

  function callerSignal(service: object, signal?: AbortSignal) {
    const { fiber } = Service.caller(service);
    if (fiber.state !== FiberState.ACTIVE)
      throw new DomainError('conflict', 'A plugin cannot change the Profile during setup or cleanup');
    fiber.signal.throwIfAborted();
    return signal ?? fiber.signal;
  }

  function editEntries(entries: readonly EntryPatch[]): Layer {
    for (const { layer } of overlays) assertNotOverridden(entries, layer.plugins ?? []);
    return {
      ...user.layer,
      plugins: compact(mergeEntries(user.layer.plugins ?? [], entries), inherited),
    };
  }

  const profile = Service.track<ProfileConfigurationStore>({
    assertWritable,
    get settings() {
      return structuredClone(accepted);
    },
    async update(input, signal) {
      signal = callerSignal(this, signal);
      const patch = checkLayer(structuredClone(input), compositionSchema);
      return change(() => editEntries(patch.plugins ?? []), signal);
    },
    async patchConfig(path, fields, signal) {
      signal = callerSignal(this, signal);
      const address = [...path];
      const values = structuredClone(fields);
      if (!values || typeof values !== 'object' || Array.isArray(values))
        throw new DomainError('invalid_input', 'Invalid plugin configuration patch');
      await change(() => {
        let entries: readonly ProfileEntry[] = accepted.plugins;
        let target: ProfileEntry | undefined;
        for (const id of address) {
          target = entries.find((entry) => entry.id === id);
          if (!target) break;
          entries = target.entries ?? [];
        }
        if (!target) throw new DomainError('not_found', 'Plugin entry not found: ' + address.join('/'));
        let patch: EntryPatch = { id: target.id, config: { ...target.config, ...values } };
        for (const id of address.slice(0, -1).reverse()) patch = { id, entries: [patch] };
        return editEntries([patch]);
      }, signal);
    },
  });
  ctx.on('harness/drain', () => {
    closing = true;
    return ctx.harnessLoader.idle();
  });
  return profile;
}

interface IncludeConfig {
  file: string;
  patches: readonly string[];
}

/** Own the writable Profile and mount its declarations as one Loader subtree. */
export default {
  inject: ['harnessLoader'],
  provide: ['harnessProfile'],
  apply(ctx, { file, patches }: IncludeConfig) {
    const profile = profileStore(file, ctx, patches);
    const loader = ctx.harnessLoader;
    ctx.provide('harnessProfile', profile);
    loader.compose(ctx, (_, composition) =>
      runProfileLifecycle(loader, async () => {
        const settings = profile.settings;
        const errors = await composition.children(ctx, serverEntries(settings));
        for (const [id, error] of errors) ctx.logger.error('Plugin %s: %s', id, error);
        checkRequiredEntries(ctx, settings);
      }),
    );
  },
} satisfies Plugin.Object<IncludeConfig>;
,
  }).items,
};
const compositionFields = {
  plugins: entriesSchema({
    ...serverFields,
    browser: { anyOf: [text, { const: false }] },
    browserFor: entryId,
    required: { type: 'boolean' },
    styles: { type: 'array', items: text },
  }),
};
const compositionSchema = {
  $defs: definitions,
  type: 'object',
  additionalProperties: false,
  properties: compositionFields,
};
export const profileSchema = {
  ...compositionSchema,
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  properties: {
    include: { type: 'array', items: text },
    detached: { type: 'boolean' },
    ...compositionFields,
  },
};

type EntryPatch = Omit<ProfileEntry, 'entries'> & {
  entries?: readonly EntryPatch[];
  remove?: true;
};
type Layer = { include?: string[]; detached?: boolean; plugins?: EntryPatch[] };
type Declaration = { file: string; layer: Layer };

function checkLayer(input: unknown, schema: typeof compositionSchema): Layer {
  if (!Check(schema, input)) throw new DomainError('invalid_input', 'Invalid Profile configuration');
  const layer = input as Layer;
  function checkIds(entries: readonly EntryPatch[] = []) {
    const ids = new Set<string>();
    for (const row of entries) {
      const { id, entries: children } = row;
      if (row.remove && Object.keys(row).length !== 2)
        throw new DomainError('invalid_input', 'A removed entry declares only its ID: ' + id);
      if (ids.has(id)) throw new DomainError('invalid_input', 'Duplicate plugin entry: ' + id);
      ids.add(id);
      checkIds(children);
    }
  }
  checkIds(layer.plugins);
  return layer;
}

function readLayers(file: string, ancestors: readonly string[] = []): Declaration[] {
  const physical = realpathSync(file);
  if (ancestors.includes(physical))
    throw new Error('Cyclic Profile include: ' + [...ancestors, physical].join(' -> '));
  try {
    const yaml = parseDocument(readFileSync(file, 'utf8'), {
      schema: 'core',
      strict: true,
      uniqueKeys: true,
    });
    const issues = [...yaml.errors, ...yaml.warnings];
    if (issues.length) throw new Error(issues.map(({ message }) => message).join('\n'));
    const layer = checkLayer(yaml.toJS({ maxAliasCount: 0 }) ?? {}, profileSchema);
    return [
      ...(layer.include ?? []).flatMap((name) =>
        readLayers(fileURLToPath(resolveModule(name, physical)), [...ancestors, physical]),
      ),
      { file: physical, layer },
    ];
  } catch (error) {
    throw new Error(file + ': ' + (error instanceof Error ? error.message : String(error)), { cause: error });
  }
}

function declared(patch: EntryPatch, file: string): EntryPatch {
  return {
    ...patch,
    ...(patch.module ? { source: file } : {}),
    ...(patch.browser === undefined ? {} : { browserSource: file }),
    ...(patch.styles ? { stylesSource: file } : {}),
    ...(patch.entries ? { entries: patch.entries.map((row) => declared(row, file)) } : {}),
  };
}

function mergeEntries(previous: readonly EntryPatch[], next: readonly EntryPatch[]) {
  const entries = new Map(previous.map((row) => [row.id, row]));
  for (const row of next) {
    if (row.remove) {
      entries.set(row.id, row);
      continue;
    }
    const current = entries.get(row.id);
    const prior = current?.remove ? undefined : current;
    entries.set(row.id, {
      ...prior,
      ...row,
      ...(row.entries ? { entries: mergeEntries(prior?.entries ?? [], row.entries) } : {}),
    });
  }
  return [...entries.values()];
}

/** Keep removal declarations only when they mask a lower layer. */
function compact(entries: readonly EntryPatch[], inherited: readonly EntryPatch[]): EntryPatch[] {
  const base = new Map(inherited.map((row) => [row.id, row]));
  return entries.flatMap((row) => {
    const prior = base.get(row.id);
    if (row.remove) return prior && !prior.remove ? [row] : [];
    return [row.entries ? { ...row, entries: compact(row.entries, prior?.entries ?? []) } : row];
  });
}

function resolved(entries: readonly EntryPatch[]): ProfileEntry[] {
  return entries.flatMap(({ remove, entries, ...entry }) =>
    remove ? [] : [{ ...entry, ...(entries ? { entries: resolved(entries) } : {}) }],
  );
}

function assertNotOverridden(patch: readonly EntryPatch[], overlay: readonly EntryPatch[], prefix = '') {
  const locked = new Map(overlay.map((row) => [row.id, row]));
  for (const row of patch) {
    const prior = locked.get(row.id);
    if (!prior) continue;
    if (
      Object.keys(prior).some((key) => key !== 'id' && key !== 'entries') ||
      Object.keys(row).some((key) => key !== 'id' && key !== 'entries')
    )
      throw new DomainError('conflict', 'CLI patch overrides plugin: ' + prefix + row.id);
    assertNotOverridden(row.entries ?? [], prior.entries ?? [], prefix + row.id + '/');
  }
}

function compose(declarations: readonly Declaration[]): ProfileConfiguration {
  let entries: EntryPatch[] = [];
  let detached: boolean | undefined;
  for (const { layer, file } of declarations) {
    entries = mergeEntries(
      entries,
      (layer.plugins ?? []).map((row) => declared(row, file)),
    );
    if (layer.detached !== undefined) detached = layer.detached;
  }
  const plugins = resolved(entries);
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const browserTargets = new Set<string>();
  for (const plugin of plugins) {
    if (!(plugin.module || plugin.browser))
      throw new DomainError(
        'invalid_input',
        'Profile entry requires a module or a browser entry: ' + plugin.id,
      );
    if (!plugin.module && (plugin.entries || plugin.isolate || plugin.inject))
      throw new DomainError('invalid_input', 'Cordis composition requires a server module: ' + plugin.id);
    if (plugin.required && (!plugin.module || plugin.disabled))
      throw new DomainError(
        'invalid_input',
        'Required plugin must have an enabled server module: ' + plugin.id,
      );
    if (plugin.browserFor) {
      const target = byId.get(plugin.browserFor);
      if (
        !target?.module ||
        target.id === plugin.id ||
        target.browserFor ||
        target.browser ||
        browserTargets.has(target.id)
      )
        throw new DomainError('invalid_input', 'Invalid browser companion target: ' + plugin.browserFor);
      browserTargets.add(target.id);
    }
  }
  const settings = { ...(detached === undefined ? {} : { detached }), plugins };
  serverEntries(settings);
  return settings;
}

function serverEntry(entry: ProfileEntry, prefix = ''): EntryOptions {
  const { id: localId, module, source, disabled, live, inject, config, isolate, entries } = entry;
  const id = prefix + localId;
  if (!module) throw new DomainError('invalid_input', 'Server entry requires a module: ' + id);
  if (module === 'cordis:group') {
    if (config || inject || entry.browser || entry.browserFor || entry.styles)
      throw new DomainError('invalid_input', 'A Cordis group declares child entries and isolation: ' + id);
    return {
      id,
      module,
      disabled,
      isolate,
      entries: (entries ?? []).map((child) => serverEntry(child, id + '/')),
    };
  }
  return {
    id,
    module,
    source,
    disabled,
    live,
    inject,
    config,
    isolate,
    entries: entries?.map((child) => serverEntry(child, id + '/')),
  };
}

function serverEntries(settings: ProfileConfiguration): EntryOptions[] {
  return settings.plugins.filter(({ module }) => module).map((entry) => serverEntry(entry));
}

function checkRequiredEntries(ctx: Context, { plugins }: ProfileConfiguration) {
  for (const { id, required } of plugins) {
    if (!required) continue;
    const entry = ctx.harnessLoader.get(id);
    if (!entry?.active)
      throw new DomainError(
        'invalid_input',
        'Required plugin ' +
          id +
          ' is inactive' +
          (entry?.error === undefined ? '' : ': ' + String(entry.error)),
        { cause: entry?.error },
      );
  }
}

function exportEntry(entry: ProfileEntry): Record<string, unknown> {
  const { source, browserSource, stylesSource, id, entries, ...rest } = entry;
  const printable = (name: string, from?: string) =>
    name.startsWith('./') || name.startsWith('../') ? fileURLToPath(resolveModule(name, from)) : name;
  return {
    id,
    ...rest,
    ...(rest.module ? { module: printable(rest.module, source) } : {}),
    ...(rest.browser ? { browser: printable(rest.browser, browserSource) } : {}),
    ...(rest.styles ? { styles: rest.styles.map((name) => printable(name, stylesSource)) } : {}),
    ...(entries ? { entries: entries.map(exportEntry) } : {}),
  };
}

export function readProfile(file: string, patches: readonly string[] = [], defaults = false) {
  const layers = readLayers(file);
  return compose(
    defaults ? layers.slice(0, -1) : [...layers, ...patches.flatMap((patch) => readLayers(resolve(patch)))],
  );
}

export function exportProfile(configuration: ProfileConfiguration) {
  return stringify({
    ...configuration,
    plugins: configuration.plugins.map(exportEntry),
  });
}

/** The writable layer owns its declarations. The Loader serializes accepted changes. */
function profileStore(file: string, ctx: Context, patches: readonly string[]) {
  const directory = dirname(file);
  const layers = readLayers(file);
  let user = layers.pop()!;
  const overlays = patches.flatMap((patch) => readLayers(resolve(patch)));
  const inherited = layers.reduce<EntryPatch[]>(
    (entries, { layer }) => mergeEntries(entries, layer.plugins ?? []),
    [],
  );
  const derive = (candidate: Declaration) => compose([...layers, candidate, ...overlays]);
  let accepted = derive(user);
  const listeners = new Set<() => void>();
  let closing = false;

  function assertWritable() {
    if (inProfileLifecycle(ctx.harnessLoader))
      throw new DomainError('conflict', 'A plugin cannot wait for its own Profile update');
    if (closing) throw new DomainError('unavailable', 'Profile is closing');
  }

  function change(edit: () => Layer, signal?: AbortSignal) {
    assertWritable();
    const loader = ctx.harnessLoader;
    const operation = loader.run((composition) =>
      runProfileLifecycle(loader, async () => {
        signal?.throwIfAborted();
        const next = { ...user, layer: edit() };
        const candidate = derive(next);
        await composition.children(ctx, serverEntries(candidate), () => {
          checkRequiredEntries(ctx, candidate);
          writeText(user.file, stringify(next.layer));
          user = next;
          accepted = candidate;
        });
        for (const listener of listeners) {
          try {
            listener();
          } catch (error) {
            ctx.logger.error(error);
          }
        }
        return structuredClone(candidate);
      }),
    );
    return waitFor(operation, signal).catch((error: unknown) => {
      if (
        error instanceof AggregateError &&
        error.errors.length === 1 &&
        error.errors[0] instanceof DomainError
      )
        throw error.errors[0];
      if (error instanceof EntryUpdateError) {
        if (error.cause instanceof DomainError) throw error.cause;
        throw new DomainError('invalid_input', error.message, { cause: error });
      }
      throw error;
    });
  }

  function callerSignal(service: object, signal?: AbortSignal) {
    const { fiber } = Service.caller(service);
    if (fiber.state !== FiberState.ACTIVE)
      throw new DomainError('conflict', 'A plugin cannot change the Profile during setup or cleanup');
    fiber.signal.throwIfAborted();
    return signal ?? fiber.signal;
  }

  function editEntries(entries: readonly EntryPatch[]): Layer {
    for (const { layer } of overlays) assertNotOverridden(entries, layer.plugins ?? []);
    return {
      ...user.layer,
      plugins: compact(mergeEntries(user.layer.plugins ?? [], entries), inherited),
    };
  }

  const profile = Service.track<ProfileConfigurationStore>({
    directory,
    assertWritable,
    get settings() {
      return structuredClone(accepted);
    },
    async update(input, signal) {
      signal = callerSignal(this, signal);
      const patch = checkLayer(structuredClone(input), compositionSchema);
      return change(() => editEntries(patch.plugins ?? []), signal);
    },
    async patchConfig(path, fields, signal) {
      signal = callerSignal(this, signal);
      const address = [...path];
      const values = structuredClone(fields);
      if (!values || typeof values !== 'object' || Array.isArray(values))
        throw new DomainError('invalid_input', 'Invalid plugin configuration patch');
      await change(() => {
        let entries: readonly ProfileEntry[] = accepted.plugins;
        let target: ProfileEntry | undefined;
        for (const id of address) {
          target = entries.find((entry) => entry.id === id);
          if (!target) break;
          entries = target.entries ?? [];
        }
        if (!target) throw new DomainError('not_found', 'Plugin entry not found: ' + address.join('/'));
        let patch: EntryPatch = { id: target.id, config: { ...target.config, ...values } };
        for (const id of address.slice(0, -1).reverse()) patch = { id, entries: [patch] };
        return editEntries([patch]);
      }, signal);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
  ctx.on('harness/drain', () => {
    closing = true;
    return ctx.harnessLoader.idle();
  });
  return profile;
}

interface IncludeConfig {
  file: string;
  patches: readonly string[];
}

/** Own the writable Profile and mount its declarations as one Loader subtree. */
export default {
  inject: ['harnessLoader'],
  provide: ['harnessProfile'],
  apply(ctx, { file, patches }: IncludeConfig) {
    const profile = profileStore(file, ctx, patches);
    const loader = ctx.harnessLoader;
    ctx.provide('harnessProfile', profile);
    loader.compose(ctx, (_, composition) =>
      runProfileLifecycle(loader, async () => {
        const settings = profile.settings;
        const errors = await composition.children(ctx, serverEntries(settings));
        for (const [id, error] of errors) ctx.logger.error('Plugin %s: %s', id, error);
        checkRequiredEntries(ctx, settings);
      }),
    );
  },
} satisfies Plugin.Object<IncludeConfig>;
