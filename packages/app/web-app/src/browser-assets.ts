import { Type, Check } from '@mini-harness/transport/endpoint';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, type Stats } from 'node:fs';
import { dirname, extname, join, relative, resolve, toNamespacedPath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findPackageJSON } from 'node:module';
import { resolveModule } from '@mini-harness/platform/modules';
import type { BrowserBootstrap } from '@mini-harness/transport/client-bootstrap';
import type { Context } from '@catyugu/mini-harness/cordis';
import { configurationFields } from '@mini-harness/platform/config';
import { profileEntries } from '@mini-harness/cordis-include/profile';
import { browserDeclaration, clientEndpointsSchema } from './frontend.ts';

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
    if (!publicPath(file) || !publishableAsset(extname(file))) throw new Error('Invalid Vite asset: ' + file);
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
  if (!publicPath(file) || !extensions.includes(extname(file)) || !output.files.has(file))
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
function readBuild(path: string) {
  const info = lstatSync(path);
  if (!info.isFile() || info.nlink !== 1 || relative(path, realpathSync(path)) || extname(path) !== '.json')
    throw new Error('Invalid browser manifest');
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Check(viteManifest, parsed)) throw new Error('Invalid Vite manifest');
  const manifest = parsed;
  const files = new Set<string>();
  for (const chunk of Object.values(manifest)) {
    files.add(chunk.file);
    for (const asset of [...(chunk.css ?? []), ...(chunk.assets ?? [])]) files.add(asset);
  }
  const output = publishFiles(dirname(path), files);
  const entries = new Map<string, string>();
  for (const [key, chunk] of Object.entries(manifest)) {
    if (!chunk.isEntry) continue;
    for (const entry of new Set([key, chunk.name ?? key])) {
      if (entries.has(entry)) throw new Error('Ambiguous Vite entry: ' + entry);
      entries.set(entry, key);
    }
  }
  function entry(name: string) {
    const key = entries.get(name);
    if (key === undefined) throw new Error('Missing Vite entry: ' + name);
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
    return { browser: assetUrl(output, manifest[key]!.file, scriptExtensions), styles: [...styles] };
  }
  return { entry, entries, output };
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

export function browserBuild(libraries: readonly string[] = [], source?: string, fallback?: string) {
  const path = fileURLToPath(import.meta.resolve('@catyugu/mini-harness/web-app/manifest'));
  const shell = readBuild(path);
  const builds = new Map([[path, shell]]);
  const imports = new Map<string, string>();
  const styles = new Set<string>();
  const providers = new Map<string, string>();

  function publish(name: string, asset: ReturnType<typeof shell.entry>) {
    const existing = imports.get(name);
    if (existing !== undefined && existing !== asset.browser)
      throw new Error('Conflicting browser module providers: ' + name);
    imports.set(name, asset.browser);
    for (const style of asset.styles) styles.add(style);
  }

  function publishExports(path: string, build: typeof shell) {
    const owner = packageManifest(path);
    if (!owner) throw new Error('Browser resource has no owning package: ' + path);
    const { file, manifest } = owner;
    let count = 0;
    for (const [key, target] of Object.entries(manifest.exports ?? {})) {
      if (!target || typeof target !== 'object' || typeof target.browser !== 'string') continue;
      const name = manifest.name + key.slice(1);
      if (!build.entries.has(name)) continue;
      const asset = build.entry(name);
      const published = build.output.files.get(asset.browser.slice(build.output.prefix.length));
      const expected = resolve(dirname(file), target.browser);
      if (!published || !samePath(realpathSync.native(expected), realpathSync.native(published.path)))
        throw new Error(
          'Browser export does not match its Vite entry: ' +
            name +
            ' (' +
            expected +
            ' != ' +
            published?.path +
            ')',
        );
      const previous = providers.get(manifest.name);
      if (previous !== undefined && !samePath(previous, file))
        throw new Error('Conflicting browser package providers: ' + manifest.name);
      providers.set(manifest.name, file);
      publish(name, asset);
      count++;
    }
    if (!count) throw new Error('No public browser exports in Vite manifest: ' + path);
    return manifest.name;
  }

  const packageName = publishExports(path, shell);
  // React and its entry points are shell-owned dependencies, not feature exports.
  for (const [name, key] of shell.entries) {
    if (name !== key && !name.startsWith(packageName + '/')) publish(name, shell.entry(name));
  }
  for (const address of libraries) {
    const path = fileURLToPath(resolveModule(address, source, fallback));
    if (builds.has(path)) continue;
    const build = readBuild(path);
    publishExports(path, build);
    builds.set(path, build);
  }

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
  for (const path of builds.keys()) checkDependencies(path);
  return { builds, styles, imports: Object.fromEntries(imports), checkDependencies };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

export function browserPublication(ctx: Context, build: ReturnType<typeof browserBuild>) {
  const ui: BrowserBootstrap['ui'] = [];
  const errors: [string, string][] = [];
  const builds = new Map(build.builds);
  const settings = new Map<string, BrowserBootstrap['settings'][string]>();
  for (const { id, declaration } of profileEntries(ctx.harnessProfile.settings.plugins)) {
    const entry = ctx.harnessLoader.get(id);
    if (!entry?.active || !entry.module) continue;
    try {
      const schema = entry.module.plugin.Config;
      const jsonSchema = schema && 'jsonSchema' in schema ? schema.jsonSchema : undefined;
      const fields = configurationFields(jsonSchema);
      const target = record(jsonSchema)['x-config-target'] === 'home' ? 'home' : 'profile';
      if (fields.length) {
        const config = Object.fromEntries(
          Object.entries(record(entry.fiber?.effectiveConfig)).filter(([key]) => fields.includes(key)),
        );
        settings.set(id, {
          config: JSON.parse(JSON.stringify(config)),
          version: ctx.harnessProfile.configuration(declaration.id, target).version,
        });
      }
      const contribution = ctx.bail('web/frontend', id);
      const metadata = record(entry.module.metadata);
      const browser = contribution ?? metadata.browser;
      if (browser === undefined) continue;
      if (!Check(browserDeclaration, browser)) throw new Error('Invalid browser resource declaration');
      const requiredRoutes = browser.clientEndpoints ?? metadata.clientEndpoints;
      if (requiredRoutes !== undefined) {
        if (!Check(clientEndpointsSchema, requiredRoutes))
          throw new Error('Invalid Client endpoint requirements');
        if (!requiredRoutes.every(({ method, path }) => ctx.harnessRoutes.has(method, path))) continue;
      }
      const source =
        contribution || !entry.module.url ? entry.options.source : fileURLToPath(entry.module.url);
      const path = fileURLToPath(
        resolveModule(browser.manifest, source, contribution ? ctx.harnessProfile.source : undefined),
      );
      const output = builds.get(path) ?? readBuild(path);
      if (!builds.has(path)) build.checkDependencies(path);
      ui.push({ id, ...output.entry(browser.entry) });
      builds.set(path, output);
    } catch (error) {
      errors.push([id, error instanceof Error ? error.message : String(error)]);
    }
  }
  const bootstrap: BrowserBootstrap = { ui, settings: Object.fromEntries(settings) };
  if (errors.length) bootstrap.errors = Object.fromEntries(errors);
  const assets = new Map<string, PublishedAsset>();
  for (const {
    output: { prefix, files },
  } of builds.values())
    for (const [file, asset] of files) assets.set(prefix + file, asset);
  return { bootstrap, assets };
}
