import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Check } from 'typebox/value';
import { parseDocument, stringify } from 'yaml';
import { EntryUpdateError, FiberState, Service, type Context, type EntryOptions } from 'mini-harness/cordis';
import { waitFor } from '@mini-harness/platform/wait';
import { DomainError } from '@mini-harness/platform/errors';
import { writeJson, writeText } from '@mini-harness/platform/json';
import { resolveModule } from '@mini-harness/platform/modules';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import type {
  ProfileConfiguration,
  ProfileEntry,
  ScopeAddress,
} from '@mini-harness/plugin-api/configuration';
import {
  inProfileLifecycle,
  runProfileLifecycle,
  type ProfileConfigurationStore,
} from '@mini-harness/plugin-api/profile';
import { pluginIdPattern } from '@mini-harness/plugin-api/selection';

const configFile = 'cordis.yml';
const profileName = /^[a-z0-9][a-z0-9._-]*$/i;
const text = { type: 'string', pattern: '\\S' };
const entryId = { type: 'string', pattern: pluginIdPattern.source };
const serverFields = {
  module: text,
  disabled: { type: 'boolean' },
  live: { type: 'boolean' },
  inject: { type: 'array', items: text },
  isolate: { type: 'array', items: text },
  entries: { type: 'array', items: { $ref: '#/$defs/serverEntry' } },
  config: { type: ['object', 'null'] },
};
function entriesSchema(properties: object) {
  return {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: { id: entryId, ...properties },
    },
  };
}
const definitions = { serverEntry: entriesSchema(serverFields).items };
const compositionFields = {
  plugins: entriesSchema({
    ...serverFields,
    browser: { anyOf: [text, { const: false }] },
    browserFor: entryId,
    required: { type: 'boolean' },
    styles: { type: 'array', items: text },
  }),
  scopes: {
    type: 'object',
    additionalProperties: false,
    patternProperties: {
      '^[a-z][a-z0-9-]*:[a-zA-Z0-9][a-zA-Z0-9._-]*$': {
        anyOf: [
          { type: 'null' },
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              isolate: { type: 'array', items: text },
              entries: entriesSchema(serverFields),
            },
          },
        ],
      },
    },
  },
};
export const profileSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $defs: definitions,
  type: 'object',
  additionalProperties: false,
  properties: {
    include: { type: 'array', items: text },
    detached: { type: 'boolean' },
    ...compositionFields,
  },
};

type EntryPatch = Omit<ProfileEntry, 'config' | 'entries'> & {
  config?: ProfileEntry['config'] | null;
  entries?: EntryPatch[];
};
type ScopePatch = { entries?: EntryPatch[]; isolate?: string[] };
type ScopePatches = Partial<Record<ScopeAddress, ScopePatch | null>>;
type Layer = { include?: string[]; detached?: boolean; plugins?: EntryPatch[]; scopes?: ScopePatches };
type Declaration = { file: string; layer: Layer };

export function profileDirectory(name: string, paths: Paths) {
  if (!profileName.test(name) || name.toLowerCase() === 'node_modules')
    throw new Error('Invalid Profile name: ' + name);
  return join(paths.home, 'profiles', name);
}

function defaultFile(name: string) {
  if (!profileName.test(name)) throw new Error('Invalid Profile template name: ' + name);
  return fileURLToPath(new URL('../../../profiles/defaults/' + name + '.yml', import.meta.url));
}

export function initializeProfile(name: string, paths: Paths, include: readonly string[] = []) {
  return createProfile(name, paths, stringify({ ...(include.length ? { include } : {}), plugins: [] }));
}

function createProfile(name: string, paths: Paths, contents: string) {
  const directory = profileDirectory(name, paths);
  const manifest = join(directory, 'package.json');
  if (existsSync(manifest) || existsSync(join(directory, configFile)))
    throw new Error('Profile already exists: ' + name);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeJson(manifest, { name: 'mini-harness-profile-' + name.toLowerCase(), private: true, type: 'module' });
  writeText(join(directory, configFile), contents);
  return directory;
}

export function ensureProfile(name: string, paths: Paths) {
  const directory = profileDirectory(name, paths);
  if (existsSync(join(directory, configFile))) return directory;
  const template = defaultFile(name);
  if (!existsSync(template)) throw new Error('Unknown Profile: ' + name);
  return createProfile(name, paths, readFileSync(template, 'utf8'));
}

export function recreateProfile(name: string, template: string, paths: Paths) {
  const file = defaultFile(template);
  if (!existsSync(file)) throw new Error('Unknown shipped Profile template: ' + template);
  const directory = profileDirectory(name, paths);
  const contents = readFileSync(file, 'utf8');
  rmSync(directory, { recursive: true, force: true });
  return createProfile(name, paths, contents);
}

function checkLayer(
  input: unknown,
  schema:
    | typeof profileSchema
    | {
        $defs: typeof definitions;
        type: string;
        additionalProperties: boolean;
        properties: typeof compositionFields;
      },
): Layer {
  if (!Check(schema, input)) throw new DomainError('invalid_input', 'Invalid Profile configuration');
  const layer = input as Layer;
  function checkIds(entries: EntryPatch[] = []) {
    const ids = new Set<string>();
    for (const { id, entries: children } of entries) {
      if (ids.has(id)) throw new DomainError('invalid_input', 'Duplicate plugin entry: ' + id);
      ids.add(id);
      checkIds(children);
    }
  }
  checkIds(layer.plugins);
  for (const scope of Object.values(layer.scopes ?? {})) checkIds(scope?.entries);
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
    const prior = entries.get(row.id);
    entries.set(row.id, {
      ...prior,
      ...row,
      ...(row.config ? { config: { ...prior?.config, ...row.config } } : {}),
      ...(row.entries ? { entries: mergeEntries(prior?.entries ?? [], row.entries) } : {}),
    });
  }
  return [...entries.values()];
}

function mergeScopes(previous: ScopePatches, next: ScopePatches) {
  const scopes = { ...previous };
  for (const [key, scope] of Object.entries(next) as [ScopeAddress, ScopePatch | null][]) {
    const prior = scopes[key];
    scopes[key] = scope && {
      ...prior,
      ...scope,
      ...(scope.entries ? { entries: mergeEntries(prior?.entries ?? [], scope.entries) } : {}),
    };
  }
  return scopes;
}

function resolved({ config, entries, ...entry }: EntryPatch): ProfileEntry {
  return {
    ...entry,
    ...(config ? { config } : {}),
    ...(entries ? { entries: entries.map(resolved) } : {}),
  };
}

function compose(declarations: readonly Declaration[]): ProfileConfiguration {
  let entries: EntryPatch[] = [];
  let groups: ScopePatches = {};
  let detached: boolean | undefined;
  for (const { layer, file } of declarations) {
    entries = mergeEntries(
      entries,
      (layer.plugins ?? []).map((row) => declared(row, file)),
    );
    if (layer.detached !== undefined) detached = layer.detached;
    const scopes = Object.fromEntries(
      Object.entries(layer.scopes ?? {}).map(([key, scope]) => [
        key,
        scope && {
          ...scope,
          ...(scope.entries ? { entries: scope.entries.map((row) => declared(row, file)) } : {}),
        },
      ]),
    );
    groups = mergeScopes(groups, scopes);
  }
  const plugins = entries.map(resolved);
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
  const scopes: ProfileConfiguration['scopes'] = Object.fromEntries(
    Object.entries(groups).flatMap(([scope, settings]) =>
      settings
        ? [
            [
              scope,
              {
                isolate: settings.isolate,
                entries: (settings.entries ?? []).map((patch) => serverEntry(resolved(patch))),
              },
            ],
          ]
        : [],
    ),
  );
  const settings = { ...(detached === undefined ? {} : { detached }), plugins, scopes };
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
  if (entries) throw new DomainError('invalid_input', 'Only a Cordis group can declare child entries: ' + id);
  return { id, module, source, disabled, live, inject, config, isolate };
}

function serverEntries(settings: ProfileConfiguration): EntryOptions[] {
  return settings.plugins.filter(({ module }) => module).map((entry) => serverEntry(entry));
}

export function checkRequiredEntries(ctx: Context, { plugins }: ProfileConfiguration) {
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
    id: id.slice(id.lastIndexOf('/') + 1),
    ...rest,
    ...(rest.module ? { module: printable(rest.module, source) } : {}),
    ...(rest.browser ? { browser: printable(rest.browser, browserSource) } : {}),
    ...(rest.styles ? { styles: rest.styles.map((name) => printable(name, stylesSource)) } : {}),
    ...(entries ? { entries: entries.map(exportEntry) } : {}),
  };
}

export function allowsDetachment(name: string, paths: Paths, patches: readonly string[] = []) {
  return (
    compose([
      ...readLayers(join(ensureProfile(name, paths), configFile)),
      ...patches.flatMap((patch) => readLayers(resolve(patch))),
    ]).detached === true
  );
}

export function dumpProfile(name: string, paths: Paths, patches: readonly string[], defaults = false) {
  const layers = readLayers(join(ensureProfile(name, paths), configFile));
  const configuration = compose(
    defaults ? layers.slice(0, -1) : [...layers, ...patches.flatMap((patch) => readLayers(resolve(patch)))],
  );
  return stringify({
    ...configuration,
    plugins: configuration.plugins.map(exportEntry),
    scopes: Object.fromEntries(
      Object.entries(configuration.scopes).map(([key, scope]) => [
        key,
        {
          ...scope,
          entries: scope.entries?.map(exportEntry),
        },
      ]),
    ),
  });
}

/** The writable layer owns its declarations. The Loader serializes accepted changes. */
export function loadProfile(name: string, paths: Paths, ctx: Context, patches: readonly string[] = []) {
  const directory = ensureProfile(name, paths);
  const layers = readLayers(join(directory, configFile));
  let user = layers.pop()!;
  const overlays = patches.flatMap((patch) => readLayers(resolve(patch)));
  const cliEntries = new Set(overlays.flatMap(({ layer }) => layer.plugins?.map(({ id }) => id) ?? []));
  const cliScopes = new Set(overlays.flatMap(({ layer }) => Object.keys(layer.scopes ?? {})));
  const inheritedScopes = layers.reduce<ScopePatches>(
    (scopes, { layer }) => ({
      ...scopes,
      ...layer.scopes,
    }),
    {},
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

  function change(edit: () => Layer | undefined, signal?: AbortSignal) {
    assertWritable();
    const loader = ctx.harnessLoader;
    const operation = loader.run((composition) =>
      runProfileLifecycle(loader, async () => {
        signal?.throwIfAborted();
        const layer = edit();
        if (!layer) return structuredClone(accepted);
        const next = { ...user, layer };
        const previous = accepted;
        const candidate = derive(next);
        await composition.update(serverEntries(candidate), {
          configure: (current) => ctx.parallel('profile/configure-scopes', candidate.scopes, current),
          restore: (current) => ctx.parallel('profile/configure-scopes', previous.scopes, current),
          commit() {
            checkRequiredEntries(ctx, candidate);
            writeText(user.file, stringify(next.layer));
            user = next;
            accepted = candidate;
          },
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

  const profile = Service.track<ProfileConfigurationStore>({
    directory,
    assertWritable,
    get settings() {
      return structuredClone(accepted);
    },
    async update(input, signal) {
      signal = callerSignal(this, signal);
      const patch = checkLayer(structuredClone(input), {
        $defs: definitions,
        type: 'object',
        additionalProperties: false,
        properties: compositionFields,
      });
      return change(() => {
        for (const { id } of patch.plugins ?? [])
          if (cliEntries.has(id)) throw new DomainError('conflict', 'CLI patch overrides plugin: ' + id);
        for (const scope of Object.keys(patch.scopes ?? {}))
          if (cliScopes.has(scope)) throw new DomainError('conflict', 'CLI patch overrides scope: ' + scope);
        return {
          ...user.layer,
          ...(patch.plugins ? { plugins: mergeEntries(user.layer.plugins ?? [], patch.plugins) } : {}),
          ...(patch.scopes ? { scopes: mergeScopes(user.layer.scopes ?? {}, patch.scopes) } : {}),
        };
      }, signal);
    },
    async forgetScopes(keys, signal) {
      assertWritable();
      signal = callerSignal(this, signal);
      await change(() => {
        if (!keys.some((key) => accepted.scopes[key])) return;
        const scopes = { ...user.layer.scopes };
        for (const key of keys) {
          if (cliScopes.has(key)) throw new DomainError('conflict', 'CLI patch overrides scope: ' + key);
          if (inheritedScopes[key]) scopes[key] = null;
          else delete scopes[key];
        }
        return { ...user.layer, scopes };
      }, signal);
      ctx.emit('profile/scopes-forgotten', keys);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
  return {
    profile,
    entries: () => serverEntries(profile.settings),
    drain() {
      closing = true;
      return ctx.harnessLoader.idle();
    },
  };
}
