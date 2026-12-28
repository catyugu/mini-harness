import { readFileSync, realpathSync, watch, type FSWatcher } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { isMap, isSeq, isNode, type Document, type YAMLSeq } from 'yaml';
import { Context, FiberState, Service, type Plugin } from '@mini-harness/cordis';
import { EntryUpdateError, isJsExpr, type EntryComposition } from '@mini-harness/cordis-loader';
import { waitFor } from '@mini-harness/abort-wait';
import { DomainError } from '@mini-harness/operation-error';
import { withLease } from '@mini-harness/file-lease';
import { freezeJson } from '@mini-harness/immutable-json';
import { writeAtomic } from '@mini-harness/file-io';
import type { Paths } from '@mini-harness/environment';
import { resolveModule } from '@mini-harness/module-resolution';
import {
  entryRuntime,
  profileEntries,
  inProfileLifecycle,
  runProfileLifecycle,
  type ProfileConfigurationStore,
  type ProfileConfiguration,
  type ProfileEntry,
  type ProfileEntryInput,
  type ConfigurationTarget,
  type EntryConfiguration,
} from './profile.ts';
import { applyPatches, type EntryOwner, type PatchOptions } from './patch.ts';
import { entryDocument, stringifyEntryYaml } from './yaml.ts';
import { writableNode, type NodePath } from '@mini-harness/yaml-edit';

export type { PatchOptions } from './patch.ts';

export const PROFILE_PATCH_FILENAME = 'cordis.patch.yml';

export function isProfileName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-z0-9][a-z0-9._-]*$/i.test(value) &&
    value.toLowerCase() !== 'node_modules'
  );
}

export function profileDirectory(name: string, paths: Paths) {
  if (!isProfileName(name)) throw new Error('Invalid Profile name: ' + name);
  return join(paths.home, 'profiles', name);
}

/** The Profile runtime link always denotes this installation, including during read-only inspection. */
export function resolveProfileModule(name: string, parent: string) {
  return resolveModule(
    name,
    name === '@catyugu/mini-harness' || name.startsWith('@catyugu/mini-harness/') ? undefined : parent,
  );
}

/** A bare package name is the installation slot, not its current bundle export. */
function isBundlePackage(name: string) {
  return /^(?:@[\w~-][\w.~-]*\/)?[\w~-][\w.~-]*$/.test(name);
}

export function packageBundlePath(name: string, parent: string): string | undefined {
  if (!isBundlePackage(name)) throw new Error('Invalid bundle package: ' + name);
  const root = join(dirname(parent), 'node_modules', name);
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const bundle = pkg.miniHarness?.bundle;
  if (bundle === undefined) return;
  const patch = bundle?.patch;
  if (typeof patch !== 'string' || !/^\.\/.+\.ya?ml$/.test(patch) || !pkg.exports)
    throw new Error(name + ': expected a public YAML bundle export');
  const target = realpathSync(fileURLToPath(resolveProfileModule(name + patch.slice(1), parent)));
  if (!target.startsWith(realpathSync(root) + sep)) throw new Error('Bundle outside package: ' + name);
  return target;
}

function bundleFiles(parent: string, manifest?: ProfileManifest) {
  const pkg =
    !manifest || manifest.bundles.some(isBundlePackage)
      ? JSON.parse(readFileSync(parent, 'utf8'))
      : undefined;
  const profile = manifest ?? normalizeProfileManifest(pkg.miniHarness?.profile, parent);
  return profile.bundles.map((name) => {
    if (!isBundlePackage(name)) return fileURLToPath(resolveProfileModule(name, parent));
    if (!Object.hasOwn(pkg.dependencies ?? {}, name))
      throw new Error('Bundle is not a direct Profile dependency: ' + name);
    const file = packageBundlePath(name, parent);
    if (!file) throw new Error('Bundle package has no declaration: ' + name);
    return file;
  });
}

export const profileSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'array',
  items: { type: 'object', anyOf: [{ required: ['id'] }, { required: ['insert'] }] },
};

export interface ProfileManifest {
  bundles: string[];
  requires: { services: readonly string[]; entries: readonly string[] };
  toggles: readonly string[];
}

export function normalizeProfileManifest(value: unknown, file: string): ProfileManifest {
  const fail = () => new Error('Invalid Profile manifest: ' + file);
  const names = (input: unknown, ids = false): string[] => {
    if (
      !Array.isArray(input) ||
      input.some((name) => typeof name !== 'string' || !name.trim() || (ids && name.includes('/'))) ||
      new Set(input).size !== input.length
    )
      throw fail();
    return input;
  };
  if (!mapping(value)) throw fail();
  const requires = value.requires === undefined ? {} : value.requires;
  if (!mapping(requires) || Object.keys(requires).some((key) => key !== 'services' && key !== 'entries'))
    throw fail();
  return {
    bundles: names(value.bundles),
    requires: {
      services: Object.freeze(names(requires.services === undefined ? [] : requires.services)),
      entries: Object.freeze(names(requires.entries === undefined ? [] : requires.entries, true)),
    },
    toggles: Object.freeze(names(value.toggles === undefined ? [] : value.toggles, true)),
  };
}

export function readProfileManifest(directory: string): ProfileManifest {
  const file = join(directory, 'package.json');
  return normalizeProfileManifest(JSON.parse(readFileSync(file, 'utf8')).miniHarness?.profile, file);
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
  'runtime',
]);

function checkEntry(value: unknown, patch = false) {
  if (!mapping(value)) throw invalid('Invalid Profile entry: expected a mapping');
  for (const key of Object.keys(value)) {
    if (!fields.has(key) && !(patch && key === 'insert'))
      throw invalid('Invalid Profile entry field: ' + key);
  }
  const { id, name, group, config, disabled, inject, isolate, intercept, runtime } = value;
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

interface ProfileLayers<T> {
  readonly bundles: readonly T[];
  readonly profile: T;
  readonly home: T;
  readonly overlays: readonly T[];
}

type ProfileSources = ProfileLayers<ProfileSource>;

interface ProfileSource {
  readonly file: string;
  readonly text: string | undefined;
}

function readSource(file: string, optional = false): ProfileSource {
  try {
    return { file, text: readFileSync(file, 'utf8') };
  } catch (error) {
    if (!optional || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { file, text: undefined };
  }
}

function readSources(
  file: string,
  overlays: readonly string[],
  defaults = false,
  previous?: ProfileSources,
  manifest?: ProfileManifest,
  virtual = false,
): ProfileSources {
  const directory = dirname(file);
  const bundles =
    previous?.bundles.map(({ file }) => file) ??
    bundleFiles(join(virtual ? dirname(directory) : directory, 'package.json'), manifest);
  const profile = previous?.profile.file ?? file;
  const home = previous?.home.file ?? join(dirname(dirname(directory)), PROFILE_PATCH_FILENAME);
  const overlayFiles = previous?.overlays.map(({ file }) => file) ?? overlays.map((path) => resolve(path));
  return {
    bundles: bundles.map((file) => readSource(file)),
    profile: defaults || virtual ? { file: profile, text: undefined } : readSource(profile, true),
    home: defaults ? { file: home, text: undefined } : readSource(home, true),
    overlays: defaults ? [] : overlayFiles.map((file) => readSource(file)),
  };
}

/** Anonymous IDs belong to the declaration, not to shared YAML alias objects. */
function identifyEntries(
  entries: ProfileEntryInput[],
  path: NodePath,
  { file, document, packageParent }: Layer,
  used: Set<string>,
): ProfileEntry[] {
  for (const row of entries) checkEntry(row);
  for (const { id } of flatten(entries)) if (id) used.add(id);
  const declare = (rows: ProfileEntryInput[], prefix: NodePath): ProfileEntry[] =>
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
        // Relative imports keep their declaring file. Bare imports use the owning npm environment.
        moduleParent: row.name.startsWith('.') ? file : packageParent,
        ...(row.group && Array.isArray(row.config)
          ? { config: declare(row.config, [...address, 'config']) }
          : {}),
      };
    });
  return declare(entries, path);
}

interface Layer {
  file: string;
  packageParent: string;
  document: Document;
}

type Layers = ProfileLayers<Layer>;
type LayerView = { before: readonly Layer[]; target: Layer; after: readonly Layer[] };

function parseLayer({ file, text }: ProfileSource, packageParent: string): Layer {
  try {
    const document = entryDocument(text ?? '[]\n');
    if (isSeq(document.contents) && !document.contents.items.length) {
      document.contents.flow = false;
    }
    return { file, document, packageParent };
  } catch (error) {
    throw new Error('Invalid Profile YAML ' + file + ': ' + String(error), { cause: error });
  }
}
function parseLayers(sources: ProfileSources): Layers {
  const local = (source: ProfileSource) => parseLayer(source, sources.profile.file);
  return {
    bundles: sources.bundles.map((bundle) => parseLayer(bundle, bundle.file)),
    profile: local(sources.profile),
    home: local(sources.home),
    overlays: sources.overlays.map(local),
  };
}

function declared({ document }: Layer): PatchOptions[] {
  return checkPatches(document.toJS());
}

/** Validate an installed bundle without evaluating entries or requiring unrelated Profile layers. */
export function checkProfileBundle(file: string) {
  declared(parseLayer(readSource(file), file));
}

function flatten<T extends ProfileEntryInput>(entries: readonly T[]): T[] {
  return entries.flatMap((entry) => [
    entry,
    ...(entry.group && Array.isArray(entry.config) ? flatten<T>(entry.config) : []),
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
    (entries, index, path) => {
      const origin = origins[index];
      if (!origin) throw new Error('Missing patch origin');
      const { layer, position } = origin;
      return identifyEntries(entries, [position, ...path], layer, used);
    },
  );
  const ids = new Set<string>();
  for (const row of flatten(plugins)) {
    if (!row.id || ids.has(row.id)) throw invalid('Duplicate Profile entry ID: ' + row.id);
    ids.add(row.id);
    if (row.group && !Array.isArray(row.config))
      throw invalid('Group configuration must be an entry list: ' + row.id);
  }
  const settings: ProfileConfiguration = { plugins };
  return { settings, index, origins };
}

function allLayers(layers: Layers): Layer[] {
  return [...layers.bundles, layers.profile, layers.home, ...layers.overlays];
}

function layerView(layers: Layers, target: ConfigurationTarget): LayerView {
  return target === 'profile'
    ? { before: layers.bundles, target: layers.profile, after: [layers.home, ...layers.overlays] }
    : { before: [...layers.bundles, layers.profile], target: layers.home, after: layers.overlays };
}

function viewLayers(view: LayerView): Layer[] {
  return [...view.before, view.target, ...view.after];
}

function loaderEntry(entry: ProfileEntry, placement: Placement, prefix: string): ProfileEntry {
  const { id: localId, config, runtime: _runtime, ...options } = entry;
  const id = prefix + localId;
  return {
    ...options,
    id,
    config: entry.group ? loaderEntries(config, placement, id + '/') : config,
  };
}

type Placement = Pick<IncludeConfig, 'runtime' | 'defaultRuntime'>;

export function loaderEntries(
  entries: readonly ProfileEntry[],
  placement: Placement,
  prefix = '',
): ProfileEntry[] {
  return entries
    .filter((entry) => entryRuntime(entry, placement.defaultRuntime) === placement.runtime)
    .map((entry) => loaderEntry(entry, placement, prefix));
}

export function checkRequiredDeclarations(
  { plugins }: ProfileConfiguration,
  manifest: ProfileManifest,
  placement: Placement,
) {
  for (const id of manifest.requires.entries) {
    const declaration = plugins.find((row) => row.id === id);
    if (
      !declaration ||
      entryRuntime(declaration, placement.defaultRuntime) !== placement.runtime ||
      declaration.disabled === true
    )
      throw invalid('Required plugin ' + id + ' is inactive');
  }
}

function checkRequirements(
  ctx: Context,
  settings: ProfileConfiguration,
  manifest: ProfileManifest,
  placement: Placement,
) {
  checkRequiredDeclarations(settings, manifest, placement);
  for (const name of manifest.requires.services) {
    if (ctx[Context.root].get(name) === undefined)
      throw invalid('Required service ' + name + ' is unavailable');
  }
  for (const id of manifest.requires.entries) {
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
  const { moduleParent, id, name, config, ...rest } = entry;
  return {
    id,
    ...rest,
    name:
      name.startsWith('./') || name.startsWith('../')
        ? fileURLToPath(resolveModule(name, moduleParent))
        : name,
    ...(config === undefined ? {} : { config: rest.group ? config.map(exportEntry) : config }),
  };
}

export function readProfile(
  file: string,
  patches: readonly string[] = [],
  defaults = false,
  candidate?: { manifest: ProfileManifest; virtual: boolean },
) {
  const sources = readSources(file, patches, defaults, undefined, candidate?.manifest, candidate?.virtual);
  return compose(allLayers(parseLayers(sources))).settings;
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

type Composition = ReturnType<typeof compose>;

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

function editRow(layers: LayerView, current: Composition, patch: PatchOptions) {
  const targetLayer = layers.target;
  const { document } = targetLayer;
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
    if (layers.after.includes(origin.layer))
      throw new DomainError('conflict', 'Higher patch overrides plugin: ' + target.id);
    if (origin.layer !== targetLayer) {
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
function inheritConfig(layers: LayerView, current: Composition, id: string) {
  const target = current.index.get(id);
  if (!target || target.group) throw new DomainError('not_found', 'Plugin configuration not found: ' + id);
  const declaration = current.index.entry(id);
  const origin = originOf(current, declaration);
  const own = origin.layer.file === layers.target.file;
  removeConfigOverrides(layers.target.document, target, own ? origin.position : -1);
  if (own) {
    const path = [origin.position, ...declaration.path, 'config'];
    writableNode(layers.target.document, path);
    layers.target.document.deleteIn(path);
  }
}

function configuration(
  layers: LayerView,
  current: Composition,
  id: string,
  lower = compose([...layers.before, layers.target], () => {}),
): EntryConfiguration {
  const row = current.index.get(id);
  if (!row || row.group) throw new DomainError('not_found', 'Plugin configuration not found: ' + id);
  const local = lower.index.get(id);
  const owner = local && originOf(lower, lower.index.key(id, 'config'));
  const override = owner?.layer === layers.target && local?.config !== undefined ? local.config : null;
  const origin = originOf(current, current.index.key(id, 'config'));
  const editable = !layers.after.includes(origin.layer);
  let inherited = local;
  if (owner?.layer === layers.target && local?.config !== undefined) {
    const target = { ...layers.target, document: layers.target.document.clone() };
    inheritConfig({ ...layers, target }, lower, id);
    inherited = compose([...layers.before, target], () => {}).index.get(id);
  }
  return {
    config: structuredClone(row.config ?? {}),
    inherited: structuredClone(inherited?.config ?? {}),
    override: structuredClone(override),
    version: createHash('sha256')
      .update(JSON.stringify([row, inherited, override, editable, layers.target.file]))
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

function profileStore(ctx: Context, config: IncludeConfig, manifest: ProfileManifest) {
  const { file, patches, runtime, defaultRuntime } = config;
  const loader = ctx.harnessLoader;
  const initial = readSources(file, patches, false, undefined, manifest);
  const warn = (...args: [string, ...any[]]) => ctx.logger.warn(...args);
  // Derive the public declaration list and layer views from one accepted revision.
  // Edits still parse fresh sources and compare them under the file lease before persistence.
  function revision(sources: ProfileSources, layers = parseLayers(sources)) {
    const current = compose(allLayers(layers), warn);
    const entries = profileEntries(structuredClone(current.settings.plugins), defaultRuntime);
    freezeJson(entries);
    const lower = new Map<ConfigurationTarget, Composition>();
    return {
      sources,
      settings: current.settings,
      entries,
      configuration(id: string, target: ConfigurationTarget = 'profile') {
        const view = layerView(layers, target);
        if (!lower.has(target))
          lower.set(
            target,
            compose([...view.before, view.target], () => {}),
          );
        return configuration(view, current, id, lower.get(target));
      },
    };
  }
  let accepted = revision(initial);
  let closing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watchers: FSWatcher[] = [];

  async function accept(
    composition: EntryComposition,
    candidate: ReturnType<typeof revision>,
    persist?: () => void,
  ) {
    if (isDeepStrictEqual(accepted.settings, candidate.settings)) {
      persist?.();
      accepted = candidate;
      return;
    }
    const validate = () => ctx.emit('profile/validate', candidate.entries);
    validate();
    await composition.children(ctx, loaderEntries(candidate.settings.plugins, config), () => {
      checkRequirements(ctx, candidate.settings, manifest, config);
      validate();
      persist?.();
      accepted = candidate;
    });
    void ctx.parallel('profile/committed').catch((error) => ctx.logger.error(error));
  }

  async function reload() {
    const observed = readSources(file, patches, false, accepted.sources);
    if (isDeepStrictEqual(accepted.sources, observed)) return;
    await loader.run((composition) =>
      runProfileLifecycle(loader, async () => {
        if (closing) return;
        const sources = readSources(file, patches, false, accepted.sources);
        if (isDeepStrictEqual(accepted.sources, sources)) return;
        await accept(composition, revision(sources));
      }),
    );
  }

  function scheduleReload() {
    if (closing) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void reload().catch((error) => ctx.logger.error('Could not reload Profile configuration: %s', error));
    }, 100);
    timer.unref();
  }

  const watchName = (name: string) => (process.platform === 'win32' ? name.toLowerCase() : name);
  const directories = new Map<string, Set<string>>();
  const watchPaths = [
    ...initial.bundles.map(({ file }) => file),
    initial.profile.file,
    initial.home.file,
    ...initial.overlays.map(({ file }) => file),
  ];
  for (const path of watchPaths) {
    const directory = dirname(path);
    const names = directories.get(directory) ?? new Set<string>();
    names.add(watchName(basename(path)));
    directories.set(directory, names);
  }
  for (const [directory, names] of directories) {
    try {
      const watcher = watch(directory, { persistent: false, encoding: 'utf8' }, (_, filename) => {
        const name = filename?.toString();
        if (name === undefined || names.has(watchName(name))) scheduleReload();
      });
      watcher.on('error', (error) => ctx.logger.error('Profile watcher %s: %s', directory, error));
      watchers.push(watcher);
    } catch (error) {
      ctx.logger.error('Profile watcher %s: %s', directory, error);
    }
  }

  function stopWatching() {
    closing = true;
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
  }

  function assertWritable() {
    if (inProfileLifecycle(loader))
      throw new DomainError('conflict', 'A plugin cannot wait for its own Profile update');
    if (closing) throw new DomainError('unavailable', 'Profile is closing');
  }

  function change(
    edit: (document: Document, current: Composition, layers: LayerView) => void,
    signal?: AbortSignal,
    target: ConfigurationTarget = 'profile',
  ) {
    assertWritable();
    const operation = loader.run((composition) =>
      runProfileLifecycle(loader, async () => {
        signal?.throwIfAborted();
        const sources = readSources(file, patches, false, accepted.sources);
        const parsed = parseLayers(sources);
        const layers = layerView(parsed, target);
        const { target: destination, before, after } = layers;
        const current = compose(viewLayers(layers), warn);
        const masked = current.origins.some(({ layer }) => after.includes(layer));
        const previous = masked ? compose([...before, destination], warn).settings : current.settings;
        const original = String(destination.document);
        edit(destination.document, current, layers);
        const source = String(destination.document);
        if (source === original) return;
        const candidate = revision({ ...sources, [target]: { ...sources[target], text: source } }, parsed);
        if (masked)
          assertVisible(previous, compose([...before, destination], warn).settings, candidate.settings);
        await accept(composition, candidate, () => {
          signal?.throwIfAborted();
          return withLease(destination.file + '.lock', () => {
            if (!isDeepStrictEqual(readSources(file, patches, false, accepted.sources), sources)) {
              scheduleReload();
              throw new DomainError(
                'conflict',
                'Profile source changed; reload before saving: ' + destination.file,
              );
            }
            writeAtomic(destination.file, source);
          });
        });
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
    file,
    assertWritable,
    runtime,
    toggles: manifest.toggles,
    entries: () => accepted.entries,
    get settings() {
      return structuredClone(accepted.settings);
    },
    configuration: (id, target) => accepted.configuration(id, target),
    async update(input, signal) {
      signal = callerSignal(this, signal);
      const edits = checkPatches(structuredClone(input));
      await change((_, current, layers) => {
        for (const [index, patch] of edits.entries()) {
          if (index) current = compose(viewLayers(layers), () => {});
          editRow(layers, current, patch);
        }
      }, signal);
    },
    async editConfig(id, edit, signal, options) {
      signal = callerSignal(this, signal);
      await change(
        (document, current, layers) => {
          const snapshot = options && configuration(layers, current, id);
          if (snapshot && snapshot.version !== options?.version)
            throw new DomainError('conflict', 'Configuration changed; reload before saving');
          if (snapshot && options?.restore) {
            if (!snapshot.editable) throw new DomainError('conflict', snapshot.reason!);
            inheritConfig(layers, current, id);
            return;
          }
          const target = current.index.get(id);
          if (!target || target.group)
            throw new DomainError('not_found', 'Plugin configuration not found: ' + id);
          const previous = target.config ?? {};
          const next = edit(structuredClone(previous));
          if (options?.enable && target.disabled) editRow(layers, current, { id, disabled: false });
          if (isDeepStrictEqual(next, previous)) return;
          const owner = current.index.key(id, 'config');
          const origin = originOf(current, owner);
          if (layers.after.includes(origin.layer))
            throw new DomainError('conflict', 'Higher patch overrides plugin: ' + id);
          if (!owner.path.length && origin.layer === layers.target) {
            const declaration = originOf(current, current.index.entry(id));
            const after = declaration.layer === layers.target ? declaration.position : -1;
            const inheritedDocument = document.clone();
            removeConfigOverrides(inheritedDocument, target, after);
            const inherited = compose([...layers.before, { ...layers.target, document: inheritedDocument }]);
            const base = inherited.index.get(id)?.config ?? {};
            if (isDeepStrictEqual(next, base)) {
              removeConfigOverrides(document, target, after);
              return;
            }
          }
          editRow(layers, current, {
            id,
            name: target.name,
            config: next,
          });
        },
        signal,
        options?.target,
      );
    },
    async remove(ids, signal, version) {
      signal = callerSignal(this, signal);
      await change((document, current, layers) => {
        if (
          version !== undefined &&
          (ids.length !== 1 || configuration(layers, current, ids[0]!).version !== version)
        )
          throw new DomainError('conflict', 'Configuration changed; reload before removing');
        const rows = flatten(current.settings.plugins);
        const targets = rows.filter(({ id }) => ids.includes(id));
        for (const target of targets) {
          const origin = originOf(current, current.index.entry(target.id));
          if (layers.after.includes(origin.layer))
            throw new DomainError('conflict', 'Higher patch overrides plugin: ' + target.id);
        }
        const removed = new Set([...ids, ...flatten(targets).map(({ id }) => id)]);
        const groups = new Set(rows.filter(({ group }) => group).map(({ id }) => id));
        removeRows(document, removed, groups);
        const inherited = compose([...layers.before, layers.target]);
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
  scheduleReload();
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
    const manifest = readProfileManifest(dirname(config.file));
    const profile = profileStore(ctx, config, manifest);
    const loader = ctx.harnessLoader;
    ctx.provide('harnessProfile', profile);
    loader.compose(ctx, (_, composition) =>
      runProfileLifecycle(loader, async () => {
        const settings = profile.settings;
        const errors = await composition.children(ctx, loaderEntries(settings.plugins, config));
        for (const [id, error] of errors) ctx.logger.error('Plugin %s: %s', id, error);
        checkRequirements(ctx, settings, manifest, config);
        ctx.emit('profile/validate', profile.entries());
      }),
    );
  },
} satisfies Plugin.Object<IncludeConfig>;
