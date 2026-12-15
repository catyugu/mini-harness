import { readFileSync, watch, type FSWatcher } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { isMap, isSeq, isNode, type Document, type YAMLSeq } from 'yaml';
import { FiberState, Service, type Context, type Plugin } from '@mini-harness/cordis';
import {
  EntryUpdateError,
  isJsExpr,
  type EntryComposition,
  type EntryOptions,
} from '@mini-harness/cordis-loader';
import { waitFor } from '@mini-harness/platform/wait';
import { DomainError } from '@mini-harness/platform/errors';
import { writeAtomic } from '@mini-harness/platform/json';
import { resolveModule } from '@mini-harness/platform/modules';
import {
  entryRuntime,
  profileEntries,
  inProfileLifecycle,
  runProfileLifecycle,
  type ProfileConfigurationStore,
  type ProfileConfiguration,
  type ProfileEntry,
  type ConfigurationTarget,
  type EntryConfiguration,
} from './profile.ts';
import { applyPatches, type EntryOwner, type PatchOptions } from './patch.ts';
import { entryDocument, stringifyEntryYaml } from './yaml.ts';
import { writableNode, type NodePath } from '@mini-harness/platform/yaml';

export type { PatchOptions } from './patch.ts';

export const PROFILE_PATCH_FILENAME = 'cordis.patch.yml';

export const profileSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'array',
  items: { type: 'object', anyOf: [{ required: ['id'] }, { required: ['insert'] }] },
};

export interface ProfileManifest {
  bundles: string[];
}

export function readProfileManifest(directory: string): ProfileManifest {
  const file = join(directory, 'package.json');
  const value = JSON.parse(readFileSync(file, 'utf8')).miniHarness?.profile;
  if (
    !value ||
    !Array.isArray(value.bundles) ||
    value.bundles.some((name: unknown) => typeof name !== 'string' || !name)
  )
    throw new Error('Invalid Profile manifest: ' + file);
  return value;
}

function invalid(message: string) {
  return new DomainError('invalid_input', message);
}

function mapping(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && !isJsExpr(value);
}

const fields = new Set([
  'id',
  'name',
  'config',
  'group',
  'disabled',
  'inject',
  'isolate',
  'intercept',
  'required',
  'runtime',
]);

function checkEntry(value: unknown, patch = false) {
  if (!mapping(value)) throw invalid('Invalid Profile entry: expected a mapping');
  for (const key of Object.keys(value)) {
    if (!fields.has(key) && !(patch && key === 'insert'))
      throw invalid('Invalid Profile entry field: ' + key);
  }
  const { id, name, group, config, disabled, inject, isolate, intercept, required, runtime } = value;
  if (id != null && (typeof id !== 'string' || !id || id.includes('/')))
    throw invalid('Invalid Profile entry ID');
  if (name != null && (typeof name !== 'string' || !name)) throw invalid('Invalid Profile plugin name');
  if (!patch && !name) throw invalid('Profile entry requires a plugin name');
  if (runtime !== undefined && (typeof runtime !== 'string' || !runtime))
    throw invalid('Invalid plugin runtime');
  if (group != null && typeof group !== 'boolean') throw invalid('Invalid group option');
  if (disabled != null && typeof disabled !== 'boolean' && !isJsExpr(disabled))
    throw invalid('Invalid disabled option');
  if (
    inject != null &&
    !mapping(inject) &&
    !(Array.isArray(inject) && inject.every((key) => typeof key === 'string'))
  )
    throw invalid('Invalid inject option');
  if (
    isolate != null &&
    (!mapping(isolate) || Object.values(isolate).some((label) => label !== true && typeof label !== 'string'))
  )
    throw invalid('Invalid isolate option');
  if (intercept != null && !mapping(intercept)) throw invalid('Invalid intercept option');
  if (required !== undefined && typeof required !== 'boolean') throw invalid('Invalid required option');
  if (group && !patch && !Array.isArray(config)) throw invalid('Group configuration must be an entry list');
  if (group && Array.isArray(config)) for (const row of config) checkEntry(row);
}

function checkPatches(input: unknown): PatchOptions[] {
  if (!Array.isArray(input)) throw invalid('Invalid Profile configuration: expected a top-level patch list');
  for (const row of input) {
    checkEntry(row, true);
    if ('insert' in row) {
      if (!Array.isArray(row.insert)) throw invalid('Patch insert must be an entry list');
      for (const child of row.insert) checkEntry(child);
    } else if (!row.id) throw invalid('Patch requires an id or insert');
  }
  return input;
}

function readSource(file: string, optional: boolean): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (!optional || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

/** Anonymous IDs belong to the declaration, not to shared YAML alias objects. */
function identifyEntries(
  entries: ProfileEntry[],
  path: NodePath,
  { file, document }: Layer,
  used: Set<string>,
): ProfileEntry[] {
  for (const row of entries) checkEntry(row);
  for (const { id } of flatten(entries)) if (id) used.add(id);
  const declare = (rows: ProfileEntry[], prefix: NodePath): ProfileEntry[] =>
    rows.map((row, index) => {
      const address = [...prefix, index];
      let id = row.id;
      if (!id) {
        let salt = 0;
        do {
          id = createHash('sha256')
            .update(JSON.stringify([file, ...address, salt++]))
            .digest('hex')
            .slice(0, 8);
        } while (used.has(id));
        writableNode(document, [...address, 'id']);
        document.setIn([...address, 'id'], id);
        used.add(id);
      }
      return {
        ...row,
        id,
        ...(row.name ? { source: file } : {}),
        ...(row.group && Array.isArray(row.config)
          ? { config: declare(row.config, [...address, 'config']) }
          : {}),
      };
    });
  return declare(entries, path);
}

interface Layer {
  file: string;
  source: string | undefined;
  document: Document;
}

function layer(file: string, optional = false): Layer {
  const source = readSource(file, optional);
  try {
    return { file, source, document: entryDocument(source ?? '[]\n') };
  } catch (error) {
    throw new Error('Invalid Profile YAML ' + file + ': ' + String(error), { cause: error });
  }
}

function readLayers(
  file: string,
  overlays: readonly string[],
  defaults = false,
) {
  const directory = dirname(file);
  const manifest = readProfileManifest(directory);
  const bundles = manifest.bundles.map((name) =>
    layer(fileURLToPath(resolveModule(name, join(directory, 'package.json')))),
  );
  const user = defaults ? { file, source: undefined, document: entryDocument('[]') } : layer(file, true);
  const higher = defaults
    ? []
    : [
        layer(join(dirname(dirname(directory)), PROFILE_PATCH_FILENAME), true),
        ...overlays.map((path) => layer(resolve(path))),
      ];
  return { bundles, user, higher };
}

function declared({ document }: Layer): PatchOptions[] {
  return checkPatches(document.toJS());
}

function flatten(entries: readonly ProfileEntry[]): ProfileEntry[] {
  return entries.flatMap((entry) => [
    entry,
    ...(entry.group && Array.isArray(entry.config) ? flatten(entry.config) : []),
  ]);
}

function compose(layers: readonly Layer[], warn: (message: string, ...args: any[]) => void = console.warn) {
  const origins = layers.flatMap((layer) =>
    declared(layer).map((patch, position) => ({ layer, patch, position })),
  );
  const used = new Set<string>();
  const { data: plugins, index } = applyPatches(
    origins.map(({ patch }) => patch),
    warn,
    (entries, index, key) => {
      const origin = origins[index];
      if (!origin) throw new Error('Missing patch origin');
      const { layer, position } = origin;
      return identifyEntries(entries, [position, key], layer, used);
    },
  );
  const ids = new Set<string>();
  for (const row of flatten(plugins)) {
    if (!row.id || ids.has(row.id)) throw invalid('Duplicate Profile entry ID: ' + row.id);
    ids.add(row.id);
    if (!row.name) throw invalid('Profile entry requires a plugin name: ' + row.id);
    if (row.group && (!row.name || !Array.isArray(row.config)))
      throw invalid('Group configuration must be an entry list: ' + row.id);
  }
  const settings: ProfileConfiguration = { plugins };
  return { settings, index, origins };
}

function loaderEntry(entry: ProfileEntry, placement: Placement, prefix: string): EntryOptions {
  const { id: localId, name, config, required: _required, runtime: _runtime, ...options } = entry;
  const id = prefix + localId;
  if (!name) throw invalid('Loader entry requires a name: ' + id);
  return {
    ...options,
    id,
    name,
    config: entry.group ? loaderEntries(config, placement, id + '/') : config,
  };
}

type Placement = Pick<IncludeConfig, 'runtime' | 'defaultRuntime'>;

function loaderEntries(entries: readonly ProfileEntry[], placement: Placement, prefix = ''): EntryOptions[] {
  return entries
    .filter((entry) => entryRuntime(entry, placement.defaultRuntime) === placement.runtime)
    .map((entry) => loaderEntry(entry, placement, prefix));
}

function checkRequiredEntries(ctx: Context, { plugins }: ProfileConfiguration, placement: Placement) {
  for (const declaration of plugins) {
    if (!declaration.required || entryRuntime(declaration, placement.defaultRuntime) !== placement.runtime)
      continue;
    const { id } = declaration;
    const entry = ctx.harnessLoader.get(id);
    if (!entry?.active || entry.error !== undefined)
      throw invalid(
        'Required plugin ' +
          id +
          ' is inactive' +
          (entry?.error === undefined ? '' : ': ' + String(entry.error)),
      );
  }
}

function exportEntry(entry: ProfileEntry): Record<string, unknown> {
  const { source, id, name, config, ...rest } = entry;
  const printable = (name: string, from?: string) =>
    name.startsWith('./') || name.startsWith('../') ? fileURLToPath(resolveModule(name, from)) : name;
  return {
    id,
    ...rest,
    ...(name ? { name: printable(name, source) } : {}),
    ...(config === undefined ? {} : { config: rest.group ? config.map(exportEntry) : config }),
  };
}

export function readProfile(file: string, patches: readonly string[] = [], defaults = false) {
  const { bundles, user, higher } = readLayers(file, patches, defaults);
  return compose([...bundles, user, ...higher]).settings;
}

export function exportProfile(configuration: ProfileConfiguration) {
  return stringifyEntryYaml(configuration.plugins.map(exportEntry));
}

/** The AST, not the effective tree, owns persistent profile declarations. */
function deleteItem(document: Document, path: NodePath) {
  const item = writableNode(document, path);
  const list = document.getIn(path.slice(0, -1), true) as YAMLSeq;
  const index = path.at(-1) as number;
  list.items.splice(index, 1);
  const comment = isNode(item) && item.commentBefore;
  if (!comment) return;
  const next = list.items[index];
  if (isNode(next)) next.commentBefore = next.commentBefore ? comment + '\n' + next.commentBefore : comment;
  else if (!list.items.length) list.commentBefore = comment;
  else document.comment = document.comment ? comment + '\n' + document.comment : comment;
}

type Layers = ReturnType<typeof readLayers>;
type Composition = ReturnType<typeof compose>;

function targetLayers(layers: Layers, target: ConfigurationTarget): Layers {
  if (target === 'profile') return layers;
  const [home, ...higher] = layers.higher;
  if (!home) throw new Error('Missing Home layer');
  return { bundles: [...layers.bundles, layers.user], user: home, higher };
}

function cloneLayers({ bundles, user, higher }: Layers): Layers {
  const copy = (layer: Layer) => ({ ...layer, document: layer.document.clone() });
  return { bundles: bundles.map(copy), user: copy(user), higher: higher.map(copy) };
}

function originOf(composition: Composition, owner: EntryOwner) {
  const origin = composition.origins[owner.index];
  if (!origin) throw new Error('Missing patch origin');
  return origin;
}

function writeValue(document: Document, path: NodePath, previous: unknown, value: unknown) {
  if (isDeepStrictEqual(previous, value)) return;
  const node = document.getIn(path, true);
  if (isMap(node) && mapping(previous) && mapping(value)) {
    for (const key of Object.keys(previous)) {
      if (!Object.hasOwn(value, key)) {
        writableNode(document, [...path, key]);
        document.deleteIn([...path, key]);
      }
    }
    for (const [key, item] of Object.entries(value)) {
      writeValue(document, [...path, key], previous[key], item);
    }
    return;
  }
  const original = writableNode(document, path);
  const replacement = document.createNode(value, { aliasDuplicateObjects: false });
  if (isNode(original)) {
    if (original.comment !== undefined) replacement.comment = original.comment;
    if (original.commentBefore !== undefined) replacement.commentBefore = original.commentBefore;
    if (original.spaceBefore !== undefined) replacement.spaceBefore = original.spaceBefore;
  }
  document.setIn(path, replacement);
}

function editRow(layers: Layers, current: Composition, patch: PatchOptions) {
  const { user } = layers;
  const { document } = user;
  const items = document.contents;
  if (!isSeq(items)) throw invalid('Profile patch must be a YAML sequence');
  // Insertions and changes to the child list retain their ordered patch semantics.
  if (patch.insert || 'group' in patch || Array.isArray(patch.config)) {
    items.add(document.createNode(patch));
    return;
  }

  const target = patch.id ? current.index.get(patch.id) : undefined;
  if (!target || (patch.name && patch.name !== target.name) || (target.group && 'config' in patch)) {
    items.add(document.createNode(patch));
    return;
  }

  const { id, name, ...changes } = patch;
  const overrides: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(changes)) {
    const previous = Reflect.get(target, key);
    if (isDeepStrictEqual(previous, value)) continue;
    const owner = current.index.key(target.id, key);
    const origin = originOf(current, owner);
    if (layers.higher.includes(origin.layer))
      throw new DomainError('conflict', 'Higher patch overrides plugin: ' + target.id);
    if (origin.layer !== user) {
      overrides[key] = value;
      continue;
    }
    writeValue(document, [origin.position, ...owner.path, key], previous, value);
  }
  if (Object.keys(overrides).length)
    items.add(document.createNode({ id, ...(name === undefined ? {} : { name }), ...overrides }));
}

function removeConfigOverrides(document: Document, target: ProfileEntry, after: number) {
  const patches = checkPatches(document.toJS());
  for (const [index, row] of [...patches.entries()].reverse()) {
    if (index <= after) break;
    if (row.id !== target.id || row.insert || !('config' in row) || (row.name && row.name !== target.name))
      continue;
    if (Object.keys(row).every((key) => ['id', 'name', 'config'].includes(key))) {
      deleteItem(document, [index]);
    } else {
      writableNode(document, [index, 'config']);
      document.deleteIn([index, 'config']);
    }
  }
}

/** Remove only this target's configuration, preserving declarations and unrelated fields. */
function inheritConfig(layers: Layers, current: Composition, id: string) {
  const target = current.index.get(id);
  if (!target || target.group) throw new DomainError('not_found', 'Plugin configuration not found: ' + id);
  const declaration = current.index.entry(id);
  const origin = originOf(current, declaration);
  const own = origin.layer.file === layers.user.file;
  removeConfigOverrides(layers.user.document, target, own ? origin.position : -1);
  if (own) {
    const path = [origin.position, ...declaration.path, 'config'];
    writableNode(layers.user.document, path);
    layers.user.document.deleteIn(path);
  }
}

function configuration(layers: Layers, id: string): EntryConfiguration {
  const current = compose([...layers.bundles, layers.user, ...layers.higher], () => {});
  const row = current.index.get(id);
  if (!row || row.group) throw new DomainError('not_found', 'Plugin configuration not found: ' + id);
  const lower = compose([...layers.bundles, layers.user], () => {});
  const local = lower.index.get(id);
  const owner = local && originOf(lower, lower.index.key(id, 'config'));
  const override = owner?.layer === layers.user && local?.config !== undefined ? local.config : null;
  const origin = originOf(current, current.index.key(id, 'config'));
  const editable = !layers.higher.includes(origin.layer);
  const inheritedLayers = { ...layers, user: { ...layers.user, document: layers.user.document.clone() } };
  if (local) inheritConfig(inheritedLayers, lower, id);
  const inherited = compose([...inheritedLayers.bundles, inheritedLayers.user], () => {});
  return {
    config: structuredClone(row.config ?? {}),
    inherited: structuredClone(inherited.index.get(id)?.config ?? {}),
    override: structuredClone(override),
    version: createHash('sha256')
      .update(JSON.stringify([row, inherited.index.get(id), override, editable, layers.user.file]))
      .digest('hex'),
    editable,
    ...(!editable ? { reason: 'A higher patch owns this configuration' } : {}),
  };
}

function removeRows(document: Document, ids: ReadonlySet<string>, groups: ReadonlySet<string>) {
  function remove(rows: PatchOptions[], path: NodePath) {
    for (const [index, row] of [...rows.entries()].reverse()) {
      const address = [...path, index];
      if (ids.has(row.id ?? '')) {
        deleteItem(document, address);
        continue;
      }
      if (row.insert) {
        remove(row.insert, [...address, 'insert']);
        const children = document.getIn([...address, 'insert'], true);
        if (isSeq(children) && !children.items.length) deleteItem(document, address);
      } else if ((row.group || groups.has(row.id ?? '')) && Array.isArray(row.config)) {
        remove(row.config, [...address, 'config']);
      }
    }
  }
  remove(checkPatches(document.toJS()), []);
}

function assertVisible(
  before: ProfileConfiguration,
  after: ProfileConfiguration,
  effective: ProfileConfiguration,
) {
  const entries = ({ plugins }: ProfileConfiguration) =>
    new Map(
      flatten(plugins).map(({ config, ...row }) => [
        row.id,
        { ...row, config: row.group ? config.map(({ id }: ProfileEntry) => id) : config },
      ]),
    );
  const previous = entries(before);
  const intended = entries(after);
  const actual = entries(effective);
  for (const id of new Set([...previous.keys(), ...intended.keys()])) {
    const old = previous.get(id);
    const next = intended.get(id);
    const result = actual.get(id);
    if (isDeepStrictEqual(old, next)) continue;
    if (next && result) {
      const fields = new Set([...Object.keys(old ?? {}), ...Object.keys(next)]);
      if (
        [...fields].every(
          (key) =>
            isDeepStrictEqual(Reflect.get(old ?? {}, key), Reflect.get(next, key)) ||
            isDeepStrictEqual(Reflect.get(next, key), Reflect.get(result, key)),
        )
      )
        continue;
    } else if (next === result) continue;
    throw new DomainError('conflict', 'Higher patch overrides plugin: ' + id);
  }
}

function profileStore(ctx: Context, config: IncludeConfig) {
  const { file, patches, runtime, defaultRuntime } = config;
  const loader = ctx.harnessLoader;
  const initial = readLayers(file, patches);
  const inputs = [...initial.bundles, initial.user, ...initial.higher];
  const warn = (...args: [string, ...any[]]) => ctx.logger.warn(...args);
  let accepted = { layers: initial, settings: compose(inputs, warn).settings };
  let closing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watches = new Map<string, { watcher: FSWatcher; names: Set<string> }>();

  async function accept(
    composition: EntryComposition,
    candidate: typeof accepted,
    persist?: () => void,
  ) {
    const { settings } = candidate;
    if (isDeepStrictEqual(accepted.settings, settings)) {
      persist?.();
      accepted = candidate;
      return;
    }
    const validate = () =>
      ctx.emit('profile/validate', profileEntries(structuredClone(settings.plugins), defaultRuntime));
    validate();
    await composition.children(ctx, loaderEntries(settings.plugins, config), () => {
      checkRequiredEntries(ctx, settings, config);
      // The candidate can activate a new runtime validator.
      validate();
      persist?.();
      accepted = candidate;
    });
    void ctx.parallel('profile/committed').catch((error) => ctx.logger.error(error));
  }

  function scheduleReload() {
    if (closing) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void loader
        .run((composition) =>
          runProfileLifecycle(loader, async () => {
            if (closing) return;
            const layers = readLayers(file, patches);
            const all = [...layers.bundles, layers.user, ...layers.higher];
            await accept(composition, { layers, settings: compose(all, warn).settings });
            watchLayers(all);
          }),
        )
        .catch((error) => ctx.logger.error('Could not reload Profile configuration: %s', error));
    }, 100);
    timer.unref();
  }

  const watchName = (name: string) => (process.platform === 'win32' ? name.toLowerCase() : name);

  function watchLayers(layers: readonly Layer[]) {
    if (closing) return;
    const directories = new Map<string, Set<string>>();
    for (const { file } of layers) {
      const directory = dirname(file);
      const names = directories.get(directory) ?? new Set<string>();
      names.add(watchName(basename(file)));
      directories.set(directory, names);
    }
    for (const [directory, { watcher }] of watches) {
      if (directories.has(directory)) continue;
      watcher.close();
      watches.delete(directory);
    }
    for (const [directory, names] of directories) {
      const existing = watches.get(directory);
      if (existing) {
        if (!isDeepStrictEqual(existing.names, names)) scheduleReload();
        existing.names = names;
        continue;
      }
      try {
        // Watch the directory, not the inode: editors commonly replace a file by rename.
        const watcher = watch(directory, { persistent: false }, (_, filename) => {
          if (filename === null || watches.get(directory)?.names.has(watchName(filename))) scheduleReload();
        });
        watches.set(directory, { watcher, names });
        watcher.on('error', (error) => {
          ctx.logger.error('Profile watcher %s: %s', directory, error);
          if (watches.get(directory)?.watcher !== watcher) return;
          watches.delete(directory);
          watcher.close();
        });
        // Cover writes between reading the layer and installing its watcher, including startup.
        scheduleReload();
      } catch (error) {
        ctx.logger.error('Profile watcher %s: %s', directory, error);
      }
    }
  }

  function stopWatching() {
    closing = true;
    clearTimeout(timer);
    for (const { watcher } of watches.values()) watcher.close();
    watches.clear();
  }

  function assertWritable() {
    if (inProfileLifecycle(loader))
      throw new DomainError('conflict', 'A plugin cannot wait for its own Profile update');
    if (closing) throw new DomainError('unavailable', 'Profile is closing');
  }

  function change(
    edit: (document: Document, current: Composition, layers: Layers) => void,
    signal?: AbortSignal,
    target: ConfigurationTarget = 'profile',
  ) {
    assertWritable();
    const operation = loader.run((composition) =>
      runProfileLifecycle(loader, async () => {
        signal?.throwIfAborted();
        const sources = readLayers(file, patches);
        const layers = targetLayers(sources, target);
        const { user, bundles, higher } = layers;
        const lower = [...bundles, user];
        const all = [...lower, ...higher];
        const current = compose(all, warn);
        const before = String(user.document);
        const masked = current.origins.some(({ layer }) => higher.includes(layer));
        const previous = masked ? compose(lower, warn).settings : current.settings;
        edit(user.document, current, layers);
        if (String(user.document) === before) return;
        const candidate = compose(all, warn).settings;
        if (masked) assertVisible(previous, compose(lower, warn).settings, candidate);
        await accept(composition, { layers: sources, settings: candidate }, () => {
          signal?.throwIfAborted();
          for (const layer of all) {
            if (readSource(layer.file, true) === layer.source) continue;
            scheduleReload();
            throw new DomainError('conflict', 'Profile source changed; reload before saving: ' + layer.file);
          }
          const source = String(user.document);
          writeAtomic(user.file, source);
          user.source = source;
        });
        watchLayers(all);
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

  const profile = Service.track<ProfileConfigurationStore>({
    assertWritable,
    runtime,
    entries: () => profileEntries(structuredClone(accepted.settings.plugins), defaultRuntime),
    get settings() {
      return structuredClone(accepted.settings);
    },
    configuration(id, target = 'profile') {
      return configuration(targetLayers(cloneLayers(accepted.layers), target), id);
    },
    async update(input, signal) {
      signal = callerSignal(this, signal);
      const edits = checkPatches(structuredClone(input));
      await change((_, current, layers) => {
        for (const [index, patch] of edits.entries()) {
          if (index) current = compose([...layers.bundles, layers.user, ...layers.higher], () => {});
          editRow(layers, current, patch);
        }
      }, signal);
    },
    async editConfig(id, edit, signal, options) {
      signal = callerSignal(this, signal);
      await change(
        (document, current, layers) => {
          if (options && configuration(layers, id).version !== options.version)
            throw new DomainError('conflict', 'Configuration changed; reload before saving');
          if (options?.restore) {
            const snapshot = configuration(layers, id);
            if (!snapshot.editable) throw new DomainError('conflict', snapshot.reason!);
            inheritConfig(layers, current, id);
            return;
          }
          const target = current.index.get(id);
          if (!target || target.group)
            throw new DomainError('not_found', 'Plugin configuration not found: ' + id);
          const previous = target.config ?? {};
          const config = edit(structuredClone(previous));
          if (options?.enable && target.disabled) editRow(layers, current, { id, disabled: false });
          if (isDeepStrictEqual(config, previous)) return;
          const owner = current.index.key(id, 'config');
          const origin = originOf(current, owner);
          if (layers.higher.includes(origin.layer))
            throw new DomainError('conflict', 'Higher patch overrides plugin: ' + id);
          if (!owner.path.length && origin.layer === layers.user) {
            const declaration = originOf(current, current.index.entry(id));
            const after = declaration.layer === layers.user ? declaration.position : -1;
            const inheritedDocument = document.clone();
            removeConfigOverrides(inheritedDocument, target, after);
            const inherited = compose([
              ...layers.bundles,
              {
                ...layers.user,
                document: inheritedDocument,
              },
            ]);
            const base = inherited.index.get(id)?.config ?? {};
            if (isDeepStrictEqual(config, base)) {
              removeConfigOverrides(document, target, after);
              return;
            }
          }
          editRow(layers, current, {
            id,
            ...(target.name === undefined ? {} : { name: target.name }),
            config,
          });
        },
        signal,
        options?.target,
      );
    },
    async remove(ids, signal, version) {
      signal = callerSignal(this, signal);
      await change((document, current, layers) => {
        if (version !== undefined && (ids.length !== 1 || configuration(layers, ids[0]!).version !== version))
          throw new DomainError('conflict', 'Configuration changed; reload before removing');
        const rows = flatten(current.settings.plugins);
        const targets = rows.filter(({ id }) => ids.includes(id));
        for (const target of targets) {
          const origin = originOf(current, current.index.entry(target.id));
          if (layers.higher.includes(origin.layer))
            throw new DomainError('conflict', 'Higher patch overrides plugin: ' + target.id);
        }
        const removed = new Set([...ids, ...flatten(targets).map(({ id }) => id)]);
        const groups = new Set(rows.filter(({ group }) => group).map(({ id }) => id));
        removeRows(document, removed, groups);
        const inherited = compose([...layers.bundles, layers.user]);
        for (const id of ids) {
          if (inherited.index.get(id)) editRow(layers, inherited, { id, disabled: true });
        }
      }, signal);
    },
  });
  ctx.effect(() => stopWatching);
  ctx.on('harness/drain', () => {
    stopWatching();
    return loader.idle();
  });
  watchLayers(inputs);
  return profile;
}

interface IncludeConfig {
  file: string;
  patches: readonly string[];
  runtime?: string;
  defaultRuntime?: string;
}

export default {
  inject: ['harnessLoader'],
  provide: ['harnessProfile'],
  apply(ctx, config: IncludeConfig) {
    const profile = profileStore(ctx, config);
    const loader = ctx.harnessLoader;
    ctx.provide('harnessProfile', profile);
    loader.compose(ctx, (_, composition) =>
      runProfileLifecycle(loader, async () => {
        const settings = profile.settings;
        const errors = await composition.children(ctx, loaderEntries(settings.plugins, config));
        for (const [id, error] of errors) ctx.logger.error('Plugin %s: %s', id, error);
        checkRequiredEntries(ctx, settings, config);
        ctx.emit('profile/validate', profileEntries(settings.plugins, config.defaultRuntime));
      }),
    );
  },
} satisfies Plugin.Object<IncludeConfig>;
