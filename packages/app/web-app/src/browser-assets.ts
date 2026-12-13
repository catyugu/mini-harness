import { Type, Check } from '@mini-harness/transport/endpoint';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, type Stats } from 'node:fs';
import { dirname, extname, join, relative, toNamespacedPath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findPackageJSON } from 'node:module';
import { profileModuleParent, resolveModule } from '@mini-harness/platform/modules';
import type { BrowserBootstrap } from '@mini-harness/transport/client-bootstrap';
import type { Context } from '@mini-harness/cordis';
import { configurationFields } from '@mini-harness/platform/config';
import { assertData, profileEntries } from '@mini-harness/cordis-include/profile';

export const publicRoot = dirname(fileURLToPath(import.meta.resolve('@catyugu/mini-harness/web-app/shell')));
export const mimeTypes = new Map([
  ['.avif', 'image/avif'],
  ['.css', 'text/css'],
  ['.gif', 'image/gif'],
  ['.html', 'text/html'],
  ['.ico', 'image/x-icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.js', 'text/javascript'],
  ['.json', 'application/json'],
  ['.mjs', 'text/javascript'],
  ['.otf', 'font/otf'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.ttf', 'font/ttf'],
  ['.wasm', 'application/wasm'],
  ['.webmanifest', 'application/manifest+json'],
  ['.webp', 'image/webp'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
]);
const publicSegment = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/;

export function publicPath(file: string) {
  return file.split('/').every((part) => publicSegment.test(part) && part.toLowerCase() !== 'node_modules');
}

function version(info: Stats) {
  return [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':');
}

export type PublishedAsset = { path: string; version: string };
export function matchesAsset(info: Stats, asset: PublishedAsset) {
  return version(info) === asset.version;
}

function publishableAsset(extension: string) {
  return mimeTypes.has(extension) && !['.html', '.ico', '.webmanifest'].includes(extension);
}

function publishFiles(root: string, files: ReadonlySet<string>) {
  const hash = createHash('sha256').update(root);
  const published = new Map<string, PublishedAsset>();
  for (const file of [...files].sort()) {
    if (file === 'manifest.json' || !publicPath(file) || !publishableAsset(extname(file)))
      throw new Error('Invalid Vite asset: ' + file);
    const path = join(root, file);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info?.isFile() || info.nlink !== 1 || relative(path, realpathSync(path)))
      throw new Error('Missing or invalid Vite asset: ' + file);
    const revision = version(info);
    hash.update(JSON.stringify([file, revision]));
    published.set(file, { path, version: revision });
  }
  return { prefix: '/plugin-assets/' + hash.digest('hex').slice(0, 24) + '/', files: published };
}

function assetUrl(output: ReturnType<typeof publishFiles>, file: string, extensions: readonly string[]) {
  if (!extensions.includes(extname(file)) || !output.files.has(file))
    throw new Error('Missing or invalid browser asset: ' + file);
  return output.prefix + file;
}

const scriptExtensions = ['.js', '.mjs'];

const viteChunk = Type.Object({
  file: Type.String(),
  name: Type.Optional(Type.String()),
  isEntry: Type.Optional(Type.Boolean()),
  imports: Type.Optional(Type.Array(Type.String())),
  dynamicImports: Type.Optional(Type.Array(Type.String())),
  css: Type.Optional(Type.Array(Type.String())),
  assets: Type.Optional(Type.Array(Type.String())),
});
const viteManifest = Type.Record(Type.String(), viteChunk);
function readBuild(root: string) {
  const path = join(root, 'manifest.json');
  const info = lstatSync(path);
  if (!info.isFile() || info.nlink !== 1 || relative(path, realpathSync(path)))
    throw new Error('Invalid browser manifest');
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Check(viteManifest, parsed)) throw new Error('Invalid Vite manifest');
  const manifest = parsed;
  const files = new Set<string>();
  const entries = new Map<string, string>();
  for (const [key, chunk] of Object.entries(manifest)) {
    files.add(chunk.file);
    for (const asset of [...(chunk.css ?? []), ...(chunk.assets ?? [])]) files.add(asset);
    if (!chunk.isEntry) continue;
    if (entries.has(chunk.file)) throw new Error('Ambiguous Vite entry: ' + chunk.file);
    entries.set(chunk.file, key);
  }
  const output = publishFiles(root, files);
  function entry(file: string) {
    const key = entries.get(file);
    if (key === undefined) throw new Error('Missing Vite entry: ' + file);
    const styles = new Set<string>();
    const visited = new Set<string>();
    function collect(key: string) {
      if (visited.has(key)) return;
      visited.add(key);
      const chunk = manifest[key];
      if (!chunk) throw new Error('Missing Vite chunk: ' + key);
      for (const dependency of [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])])
        collect(dependency);
      for (const style of chunk.css ?? []) styles.add(assetUrl(output, style, ['.css']));
    }
    collect(key);
    return { browser: assetUrl(output, file, scriptExtensions), styles: [...styles] };
  }
  return { entry, manifest, output };
}

// Node's package lookup can return a Win32 extended-length path for the same file.
function samePath(left: string, right: string) {
  return !relative(toNamespacedPath(left), toNamespacedPath(right));
}

function packageManifest(path: string) {
  const file = findPackageJSON(pathToFileURL(path));
  if (!file) return;
  return {
    file: realpathSync.native(file),
    manifest: JSON.parse(readFileSync(file, 'utf8')) as {
      name: string;
      exports?: Record<string, string | { browser?: string }>;
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    },
  };
}

const browserConditions = ['browser', 'import'];

export function browserBuild(profile: string, libraries: readonly string[] = []) {
  const builds = new Map<string, ReturnType<typeof readBuild>>();
  const imports = new Map<string, string>();
  const styles = new Set<string>();
  const runtime = packageManifest(fileURLToPath(import.meta.resolve('@catyugu/mini-harness/package.json')))!;
  const providers = new Map([[runtime.manifest.name, runtime.file]]);

  function resolveBrowser(name: string, source = profile) {
    return fileURLToPath(resolveModule(name, source, browserConditions));
  }

  function load(path: string, output: typeof builds) {
    const root = dirname(path);
    const build = output.get(root) ?? readBuild(root);
    const asset = build.entry(relative(root, path));
    output.set(root, build);
    return asset;
  }

  function publish(name: string, path: string) {
    const asset = load(path, builds);
    const existing = imports.get(name);
    if (existing !== undefined && existing !== asset.browser)
      throw new Error('Conflicting browser module providers: ' + name);
    imports.set(name, asset.browser);
    for (const style of asset.styles) styles.add(style);
  }

  function publishModule(name: string) {
    const path = resolveBrowser(name);
    const owner = packageManifest(path);
    if (!owner) throw new Error('Browser module has no owning package: ' + name);
    const previous = providers.get(owner.manifest.name);
    if (previous !== undefined && !samePath(previous, owner.file))
      throw new Error('Conflicting browser package providers: ' + owner.manifest.name);
    providers.set(owner.manifest.name, owner.file);
    publish(name, path);
  }

  // The installed app's browser conditions describe its intentionally shared libraries.
  for (const [key, target] of Object.entries(runtime.manifest.exports ?? {})) {
    if (typeof target === 'object' && typeof target.browser === 'string')
      publish(
        runtime.manifest.name + key.slice(1),
        resolveBrowser(runtime.manifest.name + key.slice(1), runtime.file),
      );
  }
  // Shell-owned bundled dependencies have no corresponding npm exports.
  for (const [root, build] of builds) {
    for (const chunk of Object.values(build.manifest)) {
      if (chunk.isEntry && chunk.name && !chunk.name.startsWith(runtime.manifest.name + '/'))
        publish(chunk.name, join(root, chunk.file));
    }
  }
  for (const address of libraries) publishModule(address);

  function checkDependencies(path: string) {
    const owner = packageManifest(path);
    if (!owner) return;
    const { file, manifest } = owner;
    for (const [name, provider] of providers) {
      if (manifest.name === name) {
        if (!samePath(file, provider)) throw new Error('Conflicting browser package providers: ' + name);
      } else if (manifest.dependencies?.[name] || manifest.peerDependencies?.[name]) {
        const dependency = findPackageJSON(name, pathToFileURL(file));
        if (!dependency || !samePath(realpathSync.native(dependency), provider))
          throw new Error('Browser dependency resolves to a different package: ' + name);
      }
    }
  }
  for (const root of builds.keys()) checkDependencies(join(root, 'manifest.json'));
  return {
    profile,
    builds,
    styles,
    imports: Object.fromEntries(imports),
    checkDependencies,
    resolveBrowser,
    load,
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function browserPublication(ctx: Context, build: ReturnType<typeof browserBuild>) {
  const ui: BrowserBootstrap['ui'] = [];
  const errors: [string, string][] = [];
  const builds = new Map(build.builds);
  const settings: BrowserBootstrap['settings'] = Object.create(null);
  function publish(id: string, module: string, parent?: string, config?: unknown) {
    const path = build.resolveBrowser(module, parent);
    if (!builds.has(dirname(path))) build.checkDependencies(path);
    ui.push({ id, ...build.load(path, builds), ...(config === undefined ? {} : { config }) });
  }
  for (const { id, declaration } of profileEntries(ctx.harnessProfile.settings.plugins)) {
    const entry = ctx.harnessLoader.get(id);
    try {
      if (declaration.runtime === 'web') {
        const { group: nested, required, disabled, inject, isolate, intercept, config } = declaration;
        if (
          nested ||
          required ||
          inject ||
          isolate ||
          intercept ||
          (disabled != null && typeof disabled !== 'boolean')
        )
          throw new Error('Web entries accept a module, data configuration and a boolean disabled option');
        assertData(config);
        const group = id.slice(0, Math.max(0, id.lastIndexOf('/')));
        if (declaration.disabled || (group && !ctx.harnessLoader.get(group)?.active)) continue;
        const module = declaration.name!;
        const parent = profileModuleParent(
          module,
          declaration.source,
          build.profile,
          ctx.harnessState.paths.home,
          ctx.harnessLaunch.patches,
        );
        publish(id, module, parent, declaration.config);
        continue;
      }
      if (!entry?.active || !entry.module) continue;
      const schema = entry.module.plugin.Config;
      const jsonSchema = schema && 'jsonSchema' in schema ? schema.jsonSchema : undefined;
      const fields = configurationFields(jsonSchema);
      const target = record(jsonSchema)['x-config-target'] === 'home' ? 'home' : 'profile';
      if (fields.length) {
        const config = Object.fromEntries(
          Object.entries(record(entry.fiber?.effectiveConfig)).filter(([key]) => fields.includes(key)),
        );
        settings[id] = {
          config: JSON.parse(JSON.stringify(config)),
          version: ctx.harnessProfile.configuration(declaration.id, target).version,
        };
      }
      const contribution = ctx.bail('runtime/frontend', entry, 'web');
      if (contribution) publish(id, contribution.module, contribution.parent);
    } catch (error) {
      errors.push([id, error instanceof Error ? error.message : String(error)]);
    }
  }
  const bootstrap: BrowserBootstrap = {
    ui,
    services: ctx.harnessRoutes.services(),
    settings,
  };
  if (errors.length) bootstrap.errors = Object.fromEntries(errors);
  const assets = new Map<string, PublishedAsset>();
  for (const {
    output: { prefix, files },
  } of builds.values())
    for (const [file, asset] of files) assets.set(prefix + file, asset);
  return { bootstrap, assets };
}
