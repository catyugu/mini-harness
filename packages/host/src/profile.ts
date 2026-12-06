import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Check } from 'typebox/value';
import { parseDocument, stringify } from 'yaml';
import { FiberState, Service, ValidationError, type Context, type EntryOptions } from 'mini-harness/cordis';
import { waitFor } from '@mini-harness/platform/wait';
import { DomainError } from '@mini-harness/platform/errors';
import { writeJson, writeText } from '@mini-harness/platform/json';
import { resolveModule } from '@mini-harness/platform/modules';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import type { EntryPatch, ProfileConfiguration, ProfileEntry } from '@mini-harness/plugin-api/configuration';
import {
  inProfileLifecycle,
  runProfileLifecycle,
  type ProfileConfigurationStore,
} from '@mini-harness/plugin-api/profile';
import { pluginIdPattern } from '@mini-harness/plugin-api/selection';

const configFile = 'cordis.yml';
const profileName = /^[a-z0-9][a-z0-9._-]*$/i;
const text = { type: 'string', pattern: '\\S' };
const entryFields = {
  module: text,
  browser: { anyOf: [text, { const: false }] },
  configSchema: text,
  styles: { type: 'array', items: text },
  disabled: { type: 'boolean' },
  live: { type: 'boolean' },
  config: { type: 'object' },
};
const entry = { type: 'object', additionalProperties: false, properties: entryFields };
const compositionFields = {
  plugins: {
    type: 'array',
    items: {
      ...entry,
      required: ['id'],
      properties: { id: { type: 'string', pattern: pluginIdPattern.source }, ...entryFields },
    },
  },
  scopes: {
    type: 'object',
    additionalProperties: false,
    patternProperties: {
      '^[a-z][a-z0-9-]*:[a-zA-Z0-9][a-zA-Z0-9._-]*$': {
        type: 'object',
        additionalProperties: false,
        properties: {
          isolate: { type: 'array', items: text },
          entries: {
            type: 'object',
            additionalProperties: false,
            patternProperties: { [pluginIdPattern.source]: entry },
          },
        },
      },
    },
  },
};
export const profileSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  properties: {
    include: { type: 'array', items: text },
    detached: { type: 'boolean' },
    ...compositionFields,
  },
};

type Layer = Partial<ProfileConfiguration> & { include?: string[] };
type Declaration = { file: string; layer: Layer };

export function profileDirectory(name: string, paths: Paths) {
  if (!profileName.test(name) || name.toLowerCase() === 'node_modules')
    throw new Error('Invalid Profile name: ' + name);
  return join(paths.home, 'profiles', name);
}

function defaultFile(name: string) {
  if (!profileName.test(name)) throw new Error('Invalid Profile template name: ' + name);
  return fileURLToPath(new URL('../../../../profiles/defaults/' + name + '.yml', import.meta.url));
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
    | { type: string; additionalProperties: boolean; properties: typeof compositionFields },
): Layer {
  if (!Check(schema, input)) throw new DomainError('invalid_input', 'Invalid Profile configuration');
  const layer = input as Layer;
  const ids = new Set<string>();
  for (const { id } of layer.plugins ?? []) {
    if (ids.has(id)) throw new DomainError('invalid_input', 'Duplicate plugin entry: ' + id);
    ids.add(id);
  }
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
    ...(patch.configSchema ? { configSchemaSource: file } : {}),
    ...(patch.styles ? { stylesSource: file } : {}),
  };
}

function mergeEntries(previous: readonly ProfileEntry[], next: readonly ProfileEntry[]) {
  const entries = new Map(previous.map((row) => [row.id, row]));
  for (const row of next) {
    const prior = entries.get(row.id);
    entries.set(row.id, {
      ...prior,
      ...row,
      ...(row.config ? { config: { ...prior?.config, ...row.config } } : {}),
    });
  }
  return [...entries.values()];
}

function compose(declarations: readonly Declaration[]): ProfileConfiguration {
  let plugins: ProfileEntry[] = [];
  let scopes: ProfileConfiguration['scopes'] = {};
  let detached: boolean | undefined;
  for (const { layer, file } of declarations) {
    plugins = mergeEntries(plugins, layer.plugins?.map((row) => declared(row, file) as ProfileEntry) ?? []);
    if (layer.detached !== undefined) detached = layer.detached;
    if (layer.scopes) {
      scopes = Object.fromEntries(
        Object.entries(layer.scopes).map(([key, scope]) => [
          key,
          {
            ...scope,
            ...(scope.entries
              ? {
                  entries: Object.fromEntries(
                    Object.entries(scope.entries).map(([id, patch]) => [id, declared(patch, file)]),
                  ),
                }
              : {}),
          },
        ]),
      );
    }
  }
  for (const plugin of plugins) {
    if (plugin.configSchema && (plugin.module || typeof plugin.browser !== 'string'))
      throw new DomainError(
        'invalid_input',
        'A separate Config schema requires a browser-only entry: ' + plugin.id,
      );
    if (!(plugin.module || plugin.browser))
      throw new DomainError(
        'invalid_input',
        'Profile entry requires a module or a browser entry: ' + plugin.id,
      );
  }
  for (const [scope, settings] of Object.entries(scopes)) {
    for (const [id, entry] of Object.entries(settings.entries ?? {})) {
      if (!entry.module || entry.browser !== undefined || entry.styles || entry.configSchema)
        throw new DomainError(
          'invalid_input',
          'Scoped entry requires only a server module: ' + scope + '/' + id,
        );
    }
  }
  return { ...(detached === undefined ? {} : { detached }), plugins, scopes };
}

function serverEntries(settings: ProfileConfiguration): EntryOptions[] {
  return settings.plugins.flatMap(({ id, module, config, source, disabled, live }) =>
    module ? [{ id, module, config, source, disabled, live }] : [],
  );
}

function exportEntry<T extends EntryPatch>(entry: T) {
  const { source, browserSource, configSchemaSource, stylesSource, ...rest } = entry;
  const printable = (name: string, from?: string) =>
    name.startsWith('./') || name.startsWith('../') ? fileURLToPath(resolveModule(name, from)) : name;
  return {
    ...rest,
    ...(rest.module ? { module: printable(rest.module, source) } : {}),
    ...(rest.browser ? { browser: printable(rest.browser, browserSource) } : {}),
    ...(rest.configSchema ? { configSchema: printable(rest.configSchema, configSchemaSource) } : {}),
    ...(rest.styles ? { styles: rest.styles.map((name) => printable(name, stylesSource)) } : {}),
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
          ...(scope.entries
            ? {
                entries: Object.fromEntries(
                  Object.entries(scope.entries).map(([id, patch]) => [id, exportEntry(patch)]),
                ),
              }
            : {}),
        },
      ]),
    ),
  });
}

/** The writable layer owns its declarations. Effective settings are composed on demand. */
export function loadProfile(name: string, paths: Paths, ctx: Context, patches: readonly string[] = []) {
  const directory = ensureProfile(name, paths);
  const layers = readLayers(join(directory, configFile));
  let user = layers.pop()!;
  const overlays = patches.flatMap((patch) => readLayers(resolve(patch)));
  const cliEntries = new Set(overlays.flatMap(({ layer }) => layer.plugins?.map(({ id }) => id) ?? []));
  const cliScopes = overlays.some(({ layer }) => layer.scopes !== undefined);
  const derive = (candidate: Declaration) => compose([...layers, candidate, ...overlays]);
  const listeners = new Set<() => void>();
  let tail = Promise.resolve();
  let closing = false;

  function change(edit: () => Layer, signal?: AbortSignal) {
    if (inProfileLifecycle(ctx.harnessLoader))
      throw new DomainError('conflict', 'A plugin cannot wait for its own Profile update');
    if (closing) throw new DomainError('unavailable', 'Profile is closing');
    const operation = tail.then(() =>
      runProfileLifecycle(ctx.harnessLoader, async () => {
        signal?.throwIfAborted();
        const next = { ...user, layer: edit() };
        const previous = derive(user);
        const candidate = derive(next);
        try {
          await ctx.harnessLoader.update(serverEntries(candidate), {
            async configure() {
              await ctx.parallel('profile/configure-scopes', candidate.scopes);
              await ctx.parallel('profile/validate', candidate, previous);
            },
            async restore() {
              await ctx.parallel('profile/configure-scopes', previous.scopes);
              await ctx.parallel('profile/validate', previous);
            },
            commit() {
              writeText(user.file, stringify(next.layer));
              user = next;
            },
          });
        } finally {
          ctx.emit('profile/graph-settled');
        }
        for (const listener of listeners) {
          try {
            listener();
          } catch (error) {
            ctx.logger.error(error);
          }
        }
        return candidate;
      }),
    );
    tail = operation.then(
      () => {},
      () => {},
    );
    return waitFor(operation, signal).catch((error: unknown) => {
      if (
        error instanceof AggregateError &&
        error.errors.length === 1 &&
        error.errors[0] instanceof DomainError
      )
        throw error.errors[0];
      if (error instanceof Error && error.cause instanceof DomainError) throw error.cause;
      if (error instanceof Error && ValidationError.is(error.cause))
        throw new DomainError('invalid_input', error.message, { cause: error });
      throw error;
    });
  }

  function persistentScopes(): ProfileConfiguration['scopes'] {
    if (user.layer.scopes) return structuredClone(user.layer.scopes);
    return Object.fromEntries(
      Object.entries(compose([...layers, user]).scopes).map(([key, scope]) => [
        key,
        {
          ...scope,
          ...(scope.entries
            ? {
                entries: Object.fromEntries(
                  Object.entries(scope.entries).map(([id, patch]) => [id, exportEntry(patch)]),
                ),
              }
            : {}),
        },
      ]),
    );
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
    get settings() {
      return derive(user);
    },
    async update(input, signal) {
      signal = callerSignal(this, signal);
      const patch = checkLayer(structuredClone(input), {
        type: 'object',
        additionalProperties: false,
        properties: compositionFields,
      });
      return change(() => {
        for (const { id } of patch.plugins ?? [])
          if (cliEntries.has(id)) throw new DomainError('conflict', 'CLI patch overrides plugin: ' + id);
        if (patch.scopes && cliScopes)
          throw new DomainError('conflict', 'CLI patch overrides scoped configuration');
        return {
          ...user.layer,
          ...(patch.plugins ? { plugins: mergeEntries(user.layer.plugins ?? [], patch.plugins) } : {}),
          ...(patch.scopes ? { scopes: patch.scopes } : {}),
        };
      }, signal);
    },
    async updateScopeEntry(scope, id, config, signal) {
      signal = callerSignal(this, signal);
      await change(() => {
        if (cliScopes) throw new DomainError('conflict', 'CLI patch overrides scoped configuration');
        const scopes = persistentScopes();
        const bindings = scopes[scope];
        const entry = bindings?.entries?.[id];
        if (!entry) throw new DomainError('not_found', 'Unknown scoped plugin: ' + scope + '/' + id);
        entry.config = {
          ...entry.config,
          ...checkLayer({ plugins: [{ id, config }] }, profileSchema).plugins![0].config,
        };
        return { ...user.layer, scopes };
      }, signal);
    },
    async forgetScopes(keys, signal) {
      signal = callerSignal(this, signal);
      if (keys.some((key) => persistentScopes()[key])) {
        await change(() => {
          const scopes = persistentScopes();
          for (const key of keys) delete scopes[key];
          return { ...user.layer, scopes };
        }, signal);
      }
      ctx.emit('profile/scopes-forgotten', keys);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
  compose([...layers, user, ...overlays]);
  return {
    profile,
    entries: () => serverEntries(profile.settings),
    drain() {
      closing = true;
      return tail;
    },
  };
}
