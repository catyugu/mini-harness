import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { isMap, isSeq, isNode, type Document, type YAMLSeq } from 'yaml';
import {
  EntryUpdateError,
  FiberState,
  Service,
  isJsExpr,
  type Context,
  type EntryOptions,
  type Plugin,
} from 'mini-harness/cordis';
import { waitFor } from '@mini-harness/platform/wait';
import { DomainError } from '@mini-harness/platform/errors';
import { writeAtomic } from '@mini-harness/platform/json';
import { resolveModule } from '@mini-harness/platform/modules';
import {
  inProfileLifecycle,
  runProfileLifecycle,
  type ProfileConfigurationStore,
  type ProfileConfiguration,
  type ProfileEntry,
} from './profile.ts';
import { applyPatches, type EntryOwner, type PatchOptions } from './patch.ts';
import { entryDocument, stringifyEntryYaml } from './yaml.ts';

export { applyPatches as applyEntryPatches, type PatchOptions } from './patch.ts';

export const PROFILE_PATCH_FILENAME = 'cordis.patch.yml';

export const profileSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'array',
  items: { type: 'object', anyOf: [{ required: ['id'] }, { required: ['insert'] }] },
};

export interface ProfileManifest {
  bundles: string[];
  detached?: boolean;
}

export function readProfileManifest(directory: string): ProfileManifest {
  const file = join(directory, 'package.json');
  const value = JSON.parse(readFileSync(file, 'utf8')).miniHarness?.profile;
  if (
    !value ||
    !Array.isArray(value.bundles) ||
    value.bundles.some((name: unknown) => typeof name !== 'string' || !name) ||
    (value.detached !== undefined && typeof value.detached !== 'boolean')
  )
    throw new Error('Invalid Profile manifest: ' + file);
  return value;
}

function bundleFiles(name: string, source: string): string[] {
  // The single npm distribution exports its shipped bundles as patch files.
  if (name.startsWith('mini-harness/profiles/') && name.endsWith('.patch.yml'))
    return [fileURLToPath(resolveModule(name, source))];
  const locations = createRequire(source).resolve.paths(name) ?? [];
  const manifest = locations.map((directory) => join(directory, name, 'package.json')).find(existsSync);
  if (!manifest) throw new Error('Profile bundle not installed: ' + name);
  const patch = JSON.parse(readFileSync(manifest, 'utf8')).miniHarness?.bundle?.patch;
  const paths = typeof patch === 'string' ? [patch] : patch;
  if (!Array.isArray(paths) || !paths.length || paths.some((file) => typeof file !== 'string'))
    throw new Error('Invalid bundle patch declaration: ' + name);
  return paths.map((file) => resolve(dirname(manifest), file));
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
  'browser',
  'browserFor',
  'styles',
]);

function checkEntry(value: unknown, patch = false) {
  if (!mapping(value)) throw invalid('Invalid Profile entry: expected a mapping');
  for (const key of Object.keys(value)) {
    if (!fields.has(key) && !(patch && key === 'insert'))
      throw invalid('Invalid Profile entry field: ' + key);
  }
  const {
    id,
    name,
    group,
    config,
    disabled,
    inject,
    isolate,
    intercept,
    browser,
    browserFor,
    styles,
    required,
  } = value;
  if (id != null && (typeof id !== 'string' || !id || id.includes('/')))
    throw invalid('Invalid Profile entry ID');
  if (name != null && (typeof name !== 'string' || !name)) throw invalid('Invalid Profile plugin name');
  if (!patch && !name && !browser) throw invalid('Profile entry requires a plugin name or browser module');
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
  if (browser !== undefined && browser !== false && typeof browser !== 'string')
    throw invalid('Invalid browser module');
  if (browserFor !== undefined && typeof browserFor !== 'string') throw invalid('Invalid browser companion');
  if (styles !== undefined && (!Array.isArray(styles) || styles.some((file) => typeof file !== 'string')))
    throw invalid('Invalid browser styles');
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

function readDocument(file: string, optional: boolean) {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (!optional || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    text = '[]\n';
  }
  const document = entryDocument(text);
  checkPatches(document.toJS());
  return document;
}

/** Assign IDs only to entry lists identified by the native patch evaluator. */
function identifyEntries(
  entries: ProfileEntry[],
  path: (string | number)[],
  { file, document }: Layer,
  used: Set<string>,
) {
  const reserve = (rows: ProfileEntry[]) => {
    for (const row of rows) {
      if (row.id) used.add(row.id);
      if (row.group && Array.isArray(row.config)) reserve(row.config);
    }
  };
  for (const row of entries) checkEntry(row);
  reserve(entries);
  const assign = (rows: ProfileEntry[], prefix: (string | number)[]) => {
    for (const [index, entry] of rows.entries()) {
      const address = [...prefix, index];
      if (!entry.id) {
        let salt = 0;
        do {
          entry.id = createHash('sha256')
            .update(JSON.stringify([file, ...address, salt++]))
            .digest('hex')
            .slice(0, 8);
        } while (used.has(entry.id));
        document.setIn([...address, 'id'], entry.id);
      }
      used.add(entry.id);
      if (entry.group && Array.isArray(entry.config)) assign(entry.config, [...address, 'config']);
    }
  };
  assign(entries, path);
  return declare(entries, file);
}

interface Layer {
  file: string;
  document: Document;
  patches: PatchOptions[];
}

function layer(file: string, optional = false): Layer {
  const document = readDocument(file, optional);
  return { file, document, patches: checkPatches(document.toJS()) };
}

function readLayers(file: string, overlays: readonly string[], defaults = false) {
  const directory = dirname(file);
  const manifest = readProfileManifest(directory);
  const bundles = manifest.bundles
    .flatMap((name) => bundleFiles(name, join(directory, 'package.json')))
    .map((path) => layer(path));
  const user = defaults ? undefined : layer(file, true);
  const higher = defaults
    ? []
    : [
        layer(join(dirname(dirname(directory)), PROFILE_PATCH_FILENAME), true),
        ...overlays.map((path) => layer(resolve(path))),
      ];
  return { manifest, bundles, user, higher };
}

function declare(entries: ProfileEntry[], file: string): ProfileEntry[] {
  return entries.map((row) => ({
    ...row,
    ...(row.name ? { source: file } : {}),
    ...(row.browser === undefined ? {} : { browserSource: file }),
    ...(row.styles ? { stylesSource: file } : {}),
    ...(row.group && Array.isArray(row.config) ? { config: declare(row.config, file) } : {}),
  }));
}

function declared({ file, patches }: Layer): PatchOptions[] {
  return patches.map((row) => ({
    ...row,
    ...(row.browser === undefined ? {} : { browserSource: file }),
    ...(row.styles ? { stylesSource: file } : {}),
  }));
}

function flatten(entries: readonly ProfileEntry[]): ProfileEntry[] {
  return entries.flatMap((entry) => [
    entry,
    ...(entry.group && Array.isArray(entry.config) ? flatten(entry.config) : []),
  ]);
}

function compose(
  manifest: ProfileManifest,
  layers: readonly Layer[],
  warn: (message: string, ...args: any[]) => void = console.warn,
) {
  const origins = layers.flatMap((layer) =>
    declared(layer).map((patch, position) => ({ layer, patch, position })),
  );
  const used = new Set<string>();
  const { data: plugins, index } = applyPatches(
    [],
    origins.map(({ patch }) => patch),
    warn,
    (entries, index, key) => {
      const { layer, position } = origins[index];
      return identifyEntries(entries, [position, key], layer, used);
    },
  );
  const ids = new Set<string>();
  for (const row of flatten(plugins)) {
    if (!row.id || ids.has(row.id)) throw invalid('Duplicate Profile entry ID: ' + row.id);
    ids.add(row.id);
    if (!row.name && !row.browser)
      throw invalid('Profile entry requires a plugin name or browser module: ' + row.id);
    if (row.group && (!row.name || !Array.isArray(row.config)))
      throw invalid('Group configuration must be an entry list: ' + row.id);
  }
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const targets = new Set<string>();
  for (const plugin of plugins) {
    if (plugin.required && !plugin.name)
      throw invalid('Required plugin must have a server module: ' + plugin.id);
    if (plugin.browserFor) {
      const target = byId.get(plugin.browserFor);
      if (
        !target?.name ||
        target.id === plugin.id ||
        target.browserFor ||
        target.browser ||
        targets.has(target.id)
      )
        throw invalid('Invalid browser companion target: ' + plugin.browserFor);
      targets.add(target.id);
    }
  }
  const settings: ProfileConfiguration = { detached: manifest.detached, plugins };
  return { settings, index, origins };
}

function serverEntry(entry: ProfileEntry, prefix = ''): EntryOptions {
  const { id: localId, name, source, disabled, inject, config, isolate, intercept, group } = entry;
  const id = prefix + localId;
  if (!name) throw invalid('Server entry requires a name: ' + id);
  return {
    id,
    name,
    source,
    disabled,
    inject,
    isolate,
    intercept,
    group,
    config: group ? config.map((child: ProfileEntry) => serverEntry(child, id + '/')) : config,
  };
}

function serverEntries(settings: ProfileConfiguration): EntryOptions[] {
  return settings.plugins.filter(({ name }) => name).map((entry) => serverEntry(entry));
}

function checkRequiredEntries(ctx: Context, { plugins }: ProfileConfiguration) {
  for (const { id, required } of plugins) {
    if (!required) continue;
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
  const { source, browserSource, stylesSource, id, name, config, ...rest } = entry;
  const printable = (name: string, from?: string) =>
    name.startsWith('./') || name.startsWith('../') ? fileURLToPath(resolveModule(name, from)) : name;
  return {
    id,
    ...rest,
    ...(name ? { name: printable(name, source) } : {}),
    ...(rest.browser ? { browser: printable(rest.browser, browserSource) } : {}),
    ...(rest.styles ? { styles: rest.styles.map((name) => printable(name, stylesSource)) } : {}),
    ...(config === undefined ? {} : { config: rest.group ? config.map(exportEntry) : config }),
  };
}

export function readProfile(file: string, patches: readonly string[] = [], defaults = false) {
  const { manifest, bundles, user, higher } = readLayers(file, patches, defaults);
  return compose(manifest, [...bundles, ...(user ? [user] : []), ...higher]).settings;
}

export function exportProfile(configuration: ProfileConfiguration) {
  return stringifyEntryYaml(configuration.plugins.map(exportEntry));
}

/** The AST, not the effective tree, owns persistent profile declarations. */
function deleteItem(document: Document, items: YAMLSeq, index: number) {
  const [item] = items.items.splice(index, 1);
  const comment = isNode(item) && item.commentBefore;
  if (!comment) return;
  const next = items.items[index];
  if (isNode(next)) next.commentBefore = next.commentBefore ? comment + '\n' + next.commentBefore : comment;
  else if (!items.items.length) items.commentBefore = comment;
  else document.comment = document.comment ? comment + '\n' + document.comment : comment;
}

type Layers = ReturnType<typeof readLayers>;
type Composition = ReturnType<typeof compose>;
type NodePath = (string | number)[];

function originOf(composition: Composition, owner: EntryOwner) {
  if (owner.type === 'file') throw new Error('Profile entry has no patch owner');
  return composition.origins[owner.index];
}

function embeddedPath(document: Document, path: NodePath, id: string): NodePath | undefined {
  const items = document.getIn(path, true);
  if (!isSeq(items)) return;
  for (const [position, row] of items.items.entries()) {
    if (!isMap(row)) continue;
    const address = [...path, position];
    if (row.get('id') === id) return address;
    if (row.get('group') === true) {
      const child = embeddedPath(document, [...address, 'config'], id);
      if (child) return child;
    }
  }
}

function writeValue(document: Document, path: NodePath, previous: unknown, value: unknown) {
  if (isDeepStrictEqual(previous, value)) return;
  const node = document.getIn(path, true);
  if (isMap(node) && mapping(previous) && mapping(value)) {
    for (const key of Object.keys(previous)) {
      if (!Object.hasOwn(value, key)) document.deleteIn([...path, key]);
    }
    for (const [key, item] of Object.entries(value)) {
      writeValue(document, [...path, key], previous[key], item);
    }
    return;
  }
  const replacement = document.createNode(value);
  if (isNode(node)) {
    replacement.comment = node.comment;
    replacement.commentBefore = node.commentBefore;
    replacement.spaceBefore = node.spaceBefore;
  }
  document.setIn(path, replacement);
}

function editRow(layers: Layers, patch: PatchOptions) {
  const user = layers.user!;
  const { document } = user;
  const items = document.contents;
  if (!isSeq(items)) throw invalid('Profile patch must be a YAML sequence');
  // Insertions and changes to the child list retain their ordered patch semantics.
  if (patch.insert || 'group' in patch || Array.isArray(patch.config)) {
    items.add(document.createNode(patch));
    return;
  }

  user.patches = checkPatches(document.toJS());
  const current = compose(layers.manifest, [...layers.bundles, user, ...layers.higher], () => {});
  const target = flatten(current.settings.plugins).find(({ id }) => id === patch.id);
  if (!target || (patch.name && patch.name !== target.name) || (target.group && 'config' in patch)) {
    items.add(document.createNode(patch));
    return;
  }

  const { id, name, ...changes } = patch;
  const overrides: PatchOptions = {};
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
    const path =
      owner.type === 'embedded'
        ? embeddedPath(document, [origin.position, owner.key], target.id)
        : [origin.position];
    if (!path) throw new Error('Profile patch owner not found: ' + target.id);
    writeValue(document, [...path, key], previous, value);
  }
  if (Object.keys(overrides).length)
    items.add(document.createNode({ id, ...(name === undefined ? {} : { name }), ...overrides }));
}

function removeConfigOverrides(document: Document, target: ProfileEntry, after: number) {
  const items = document.contents;
  if (!isSeq(items)) throw invalid('Profile patch must be a YAML sequence');
  for (let index = items.items.length - 1; index > after; index--) {
    const item = items.items[index];
    if (
      !isMap(item) ||
      item.get('id') !== target.id ||
      item.has('insert') ||
      !item.has('config') ||
      (item.has('name') && item.get('name') !== target.name)
    )
      continue;
    item.delete('config');
    if (item.items.length === Number(item.has('id')) + Number(item.has('name')))
      deleteItem(document, items, index);
  }
}

function removeRows(document: Document, ids: ReadonlySet<string>, groups: ReadonlySet<string>) {
  const items = document.contents;
  if (!isSeq(items)) throw invalid('Profile patch must be a YAML sequence');
  function remove(list: YAMLSeq) {
    for (let index = list.items.length - 1; index >= 0; index--) {
      const row = list.items[index];
      if (!isMap(row)) continue;
      if (ids.has(row.get('id') as string)) {
        deleteItem(document, list, index);
        continue;
      }
      for (const key of ['insert', 'config']) {
        const children = row.get(key);
        if (
          (key === 'insert' || row.get('group') === true || groups.has(row.get('id') as string)) &&
          isSeq(children)
        ) {
          remove(children);
          if (key === 'insert' && !children.items.length) deleteItem(document, list, index);
        }
      }
    }
  }
  remove(items);
}

function profileStore(file: string, ctx: Context, patches: readonly string[]) {
  const initial = readLayers(file, patches);
  let accepted = compose(
    initial.manifest,
    [...initial.bundles, initial.user!, ...initial.higher],
    (...args) => ctx.logger.warn(...args),
  ).settings;
  let closing = false;

  function assertWritable() {
    if (inProfileLifecycle(ctx.harnessLoader))
      throw new DomainError('conflict', 'A plugin cannot wait for its own Profile update');
    if (closing) throw new DomainError('unavailable', 'Profile is closing');
  }

  function change(
    edit: (document: Document, current: Composition, layers: Layers) => void,
    signal?: AbortSignal,
  ) {
    assertWritable();
    const loader = ctx.harnessLoader;
    const operation = loader.run((composition) =>
      runProfileLifecycle(loader, async () => {
        signal?.throwIfAborted();
        const layers = readLayers(file, patches);
        const user = layers.user!;
        const current = compose(layers.manifest, [...layers.bundles, user, ...layers.higher], (...args) =>
          ctx.logger.warn(...args),
        );
        const before = String(user.document);
        edit(user.document, current, layers);
        if (String(user.document) === before) return;
        user.patches = checkPatches(user.document.toJS());
        const lower = compose(layers.manifest, [...layers.bundles, user], (...args) =>
          ctx.logger.warn(...args),
        ).settings;
        const candidate = compose(layers.manifest, [...layers.bundles, user, ...layers.higher], (...args) =>
          ctx.logger.warn(...args),
        ).settings;
        const lowerRows = new Map(flatten(lower.plugins).map((row) => [row.id, row]));
        const candidateRows = new Map(flatten(candidate.plugins).map((row) => [row.id, row]));
        const originalDocument = entryDocument(before);
        const originalUser = {
          ...user,
          document: originalDocument,
          patches: checkPatches(originalDocument.toJS()),
        };
        const priorLower = new Map(
          flatten(compose(layers.manifest, [...layers.bundles, originalUser]).settings.plugins).map((row) => [
            row.id,
            row,
          ]),
        );
        for (const id of new Set([...priorLower.keys(), ...lowerRows.keys()])) {
          const prior = priorLower.get(id);
          const next = lowerRows.get(id);
          const effective = candidateRows.get(id);
          if (isDeepStrictEqual(prior, next)) continue;
          if (!next || !effective) {
            if (next !== effective)
              throw new DomainError('conflict', 'Higher patch overrides plugin: ' + id);
            continue;
          }
          const keys = new Set([...Object.keys(prior ?? effective), ...Object.keys(next)]);
          for (const key of keys) {
            if (key === 'source' || key === 'browserSource' || key === 'stylesSource') continue;
            // Child edits are checked on their own rows; a group only owns its child list.
            const valueOf = (row: ProfileEntry, field: string) =>
              field === 'config' && row.group && Array.isArray(row.config)
                ? row.config.map(({ id }: ProfileEntry) => id)
                : Reflect.get(row, field);
            const oldValue = prior && valueOf(prior, key);
            const value = valueOf(next, key);
            if (
              (!prior || !isDeepStrictEqual(oldValue, value)) &&
              !isDeepStrictEqual(valueOf(effective, key), value)
            )
              throw new DomainError('conflict', 'Higher patch overrides plugin: ' + id);
          }
        }
        await composition.children(ctx, serverEntries(candidate), () => {
          checkRequiredEntries(ctx, candidate);
          writeAtomic(file, String(user.document));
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

  const profile = Service.track<ProfileConfigurationStore>({
    assertWritable,
    get settings() {
      return structuredClone(accepted);
    },
    async update(input, signal) {
      signal = callerSignal(this, signal);
      const edits = checkPatches(structuredClone(input));
      await change((_, __, layers) => {
        for (const patch of edits) editRow(layers, patch);
      }, signal);
    },
    async editConfig(id, edit, signal) {
      signal = callerSignal(this, signal);
      await change((document, current, layers) => {
        const target = flatten(current.settings.plugins).find((row) => row.id === id);
        if (!target || target.group)
          throw new DomainError('not_found', 'Plugin configuration not found: ' + id);
        const previous = target.config ?? {};
        const config = edit(structuredClone(previous));
        if (isDeepStrictEqual(config, previous)) return;
        const owner = current.index.key(id, 'config');
        const origin = originOf(current, owner);
        if (layers.higher.includes(origin.layer))
          throw new DomainError('conflict', 'Higher patch overrides plugin: ' + id);
        if (owner.type === 'patch' && origin.layer === layers.user) {
          const declaration = originOf(current, current.index.entry(id));
          const after = declaration.layer === layers.user ? declaration.position : -1;
          const inheritedDocument = document.clone();
          removeConfigOverrides(inheritedDocument, target, after);
          const inherited = compose(layers.manifest, [
            ...layers.bundles,
            {
              ...layers.user!,
              document: inheritedDocument,
              patches: checkPatches(inheritedDocument.toJS()),
            },
          ]).settings;
          const base = flatten(inherited.plugins).find((row) => row.id === id)?.config ?? {};
          if (isDeepStrictEqual(config, base)) {
            removeConfigOverrides(document, target, after);
            return;
          }
        }
        editRow(layers, { id, name: target.name, config });
      }, signal);
    },
    async remove(ids, signal) {
      signal = callerSignal(this, signal);
      await change((document, current, layers) => {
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
        const user = layers.user!;
        user.patches = checkPatches(document.toJS());
        const inherited = compose(layers.manifest, [...layers.bundles, user]).settings;
        const inheritedIds = new Set(flatten(inherited.plugins).map(({ id }) => id));
        for (const id of ids) {
          if (inheritedIds.has(id)) editRow(layers, { id, disabled: true });
        }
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
