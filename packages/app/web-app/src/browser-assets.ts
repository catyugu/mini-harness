import { Type, Check } from '@mini-harness/transport/endpoint';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, type Stats } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveModule } from '@mini-harness/platform/modules';
import type { BrowserBootstrap } from '@mini-harness/transport/client-bootstrap';
import type { Context } from '@catyugu/mini-harness/cordis';
import { configurationFields } from '@mini-harness/platform/config';
import { profileEntries } from '@mini-harness/cordis-include/profile';
import { browserDeclaration } from './frontend.ts';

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
    const assets = new Map<string, PublishedAsset>();
    const visited = new Set<string>();
    function add(file: string, extensions: readonly string[]) {
      const url = assetUrl(output, file, extensions);
      assets.set(url, output.files.get(file)!);
      return url;
    }
    function collect(key: string) {
      if (visited.has(key)) return;
      visited.add(key);
      if (!Object.hasOwn(manifest, key)) throw new Error('Missing Vite chunk: ' + key);
      const chunk = manifest[key]!;
      add(chunk.file, scriptExtensions);
      for (const file of chunk.assets ?? []) add(file, [extname(file)]);
      for (const dependency of [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])])
        collect(dependency);
      for (const style of chunk.css ?? []) styles.add(add(style, ['.css']));
    }
    collect(key);
    return { browser: assetUrl(output, manifest[key]!.file, scriptExtensions), styles: [...styles], assets };
  }
  return { entry, entries };
}

export function browserBuild() {
  const path = fileURLToPath(import.meta.resolve('@catyugu/mini-harness/web-app/manifest'));
  const build = readBuild(path);
  const packageFile = import.meta.resolve('@catyugu/mini-harness/package.json');
  const manifest = JSON.parse(readFileSync(fileURLToPath(packageFile), 'utf8'));
  const imports = new Map<string, string>();
  const assets = new Map<string, PublishedAsset>();
  const styles = new Set<string>();
  for (const [name, entry] of build.entries) {
    if (name === entry) continue;
    if (name.startsWith(manifest.name + '/')) {
      if (!manifest.exports['.' + name.slice(manifest.name.length)]?.browser) continue;
    }
    const asset = build.entry(name);
    imports.set(name, asset.browser);
    for (const style of asset.styles) styles.add(style);
    for (const [url, file] of asset.assets) assets.set(url, file);
  }
  return { path, build, styles, assets, imports: Object.fromEntries(imports) };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

const clientEndpointsSchema = Type.Array(Type.Object({ method: Type.String(), path: Type.String() }));

export function browserPublication(ctx: Context, build: ReturnType<typeof browserBuild>) {
  const ui: BrowserBootstrap['ui'] = [];
  const errors: [string, string][] = [];
  const builds = new Map([[build.path, build.build]]);
  const assets = new Map(build.assets);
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
      const requiredRoutes = record(entry.module.metadata).clientEndpoints;
      if (requiredRoutes !== undefined) {
        if (!Check(clientEndpointsSchema, requiredRoutes))
          throw new Error('Invalid Client endpoint requirements');
        if (!requiredRoutes.every(({ method, path }) => ctx.harnessRoutes.has(method, path))) continue;
      }
      const contribution = ctx.bail('web/frontend', id);
      const browser = contribution ?? record(entry.module.metadata).browser;
      if (browser === undefined) continue;
      if (!Check(browserDeclaration, browser)) throw new Error('Invalid browser resource declaration');
      const source =
        contribution || !entry.module.url ? entry.options.source : fileURLToPath(entry.module.url);
      const path = fileURLToPath(resolveModule(browser.manifest, source));
      const output = builds.get(path) ?? readBuild(path);
      const { assets: resources, ...frontend } = output.entry(browser.entry);
      ui.push({ id, ...frontend });
      for (const [url, file] of resources) assets.set(url, file);
      builds.set(path, output);
    } catch (error) {
      errors.push([id, error instanceof Error ? error.message : String(error)]);
    }
  }
  const bootstrap: BrowserBootstrap = { ui, settings: Object.fromEntries(settings) };
  if (errors.length) bootstrap.errors = Object.fromEntries(errors);
  return { bootstrap, assets };
}
