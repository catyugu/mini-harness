import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveModule } from '@mini-harness/platform/modules';
import type { ProfileEntry } from '@mini-harness/plugin-api/configuration';
import type { BrowserBootstrap } from '@mini-harness/ui-runtime/bootstrap';
import type { Context, LoadedModule } from 'mini-harness/cordis';

export interface Asset {
  path: string;
  mime: string;
}

const distribution = realpathSync(fileURLToPath(new URL('../../../', import.meta.url)));
const mimeTypes = new Map([
  ['.js', 'text/javascript'],
  ['.mjs', 'text/javascript'],
  ['.json', 'application/json'],
  ['.wasm', 'application/wasm'],
  ['.avif', 'image/avif'],
  ['.gif', 'image/gif'],
  ['.jpeg', 'image/jpeg'],
  ['.woff', 'font/woff'],
  ['.ttf', 'font/ttf'],
  ['.otf', 'font/otf'],
  ['.css', 'text/css'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.jpg', 'image/jpeg'],
  ['.svg', 'image/svg+xml'],
  ['.woff2', 'font/woff2'],
]);
const publicSegment = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/;
const compiledBrowserPath = /^packages\/[^/]+\/src\/(?:browser|shared)\//;

function publicPath(file: string) {
  return file.split('/').every((part) => publicSegment.test(part) && part.toLowerCase() !== 'node_modules');
}

function relativePath(root: string, path: string) {
  return relative(root, path).split(sep).join('/');
}

function fileAsset(root: string, file: string) {
  const path = join(root, file);
  const info = lstatSync(path, { throwIfNoEntry: false });
  const mime = mimeTypes.get(extname(file));
  if (!info?.isFile() || info.nlink !== 1 || relative(path, realpathSync(path)) || !mime)
    throw new Error('Invalid browser asset: ' + file);
  return { asset: { path, mime }, info };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

function jsonIfPresent(path: string): unknown {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isFile()) throw new Error('Browser metadata must be a regular file: ' + path);
  return JSON.parse(readFileSync(path, 'utf8'));
}

// A standalone file can publish its entry without package metadata. A package can
// declare its build output separately from the location of the module itself.
function browserPackage(path: string) {
  const containing = realpathSync(dirname(path));
  for (let root = containing; ; root = dirname(root)) {
    const descriptor = jsonIfPresent(join(root, 'plugin.json'));
    if (descriptor !== undefined) return { root, metadata: record(descriptor) };
    if (lstatSync(join(root, 'package.json'), { throwIfNoEntry: false })) return { root, metadata: {} };
    if (dirname(root) === root) return { root: containing, metadata: {} };
  }
}

function readBrowserAssets(
  id: string,
  root: string,
  entry: string,
  metadata: Record<string, unknown>,
  styles: readonly string[] | undefined,
) {
  const directory = metadata.browserDirectory;
  if (!publicPath(entry) || !['.js', '.mjs'].includes(extname(entry)))
    throw new Error('Invalid browser entry: ' + entry);
  if (directory !== undefined) {
    if (typeof directory !== 'string' || !publicPath(directory))
      throw new Error('Invalid browser build directory');
    if (entry.includes('/') && !entry.startsWith(directory + '/'))
      throw new Error('Browser entry must be inside its build directory');
  }
  const signature = createHash('sha256').update(root);
  const files = new Map<string, Asset>();
  function add(file: string) {
    const { asset, info } = fileAsset(root, file);
    signature.update(JSON.stringify([file, info.mtimeMs, info.size]));
    files.set(file, asset);
  }
  function scan(name: string) {
    const path = join(root, name);
    if (!lstatSync(path).isDirectory() || relative(path, realpathSync(path)))
      throw new Error('Invalid browser build directory: ' + name);
    for (const child of readdirSync(path).sort()) {
      if (!publicPath(child)) continue;
      const file = name + '/' + child;
      const info = lstatSync(join(root, file));
      if (info.isSymbolicLink()) throw new Error('Invalid browser asset: ' + file);
      if (info.isDirectory()) scan(file);
      else if (mimeTypes.has(extname(file))) add(file);
    }
  }
  if (typeof directory === 'string') scan(directory);
  if (!files.has(entry)) add(entry);
  const sheets = styles ?? [...files.keys()].filter((file) => extname(file) === '.css');
  for (const file of sheets) {
    if (!publicPath(file) || extname(file) !== '.css') throw new Error('Invalid browser stylesheet: ' + file);
    if (!files.has(file)) add(file);
  }
  const prefix =
    '/plugin-assets/' + encodeURIComponent(id) + '/' + signature.digest('hex').slice(0, 20) + '/';
  return {
    browser: prefix + entry,
    styles: sheets.map((file) => prefix + file),
    assets: new Map([...files].map(([file, asset]) => [prefix + file, asset])),
  };
}

function compiledAssets(entry: string, styles: readonly string[]) {
  if (
    !publicPath(entry) ||
    !compiledBrowserPath.test(entry) ||
    extname(entry) !== '.js' ||
    /\.(?:test|spec)\.js$/.test(entry)
  )
    throw new Error('Invalid compiled browser entry: ' + entry);
  fileAsset(distribution, entry);
  const assets = new Map<string, Asset>();
  for (const file of styles) {
    if (!publicPath(file) || !compiledBrowserPath.test(file) || extname(file) !== '.css')
      throw new Error('Invalid compiled browser stylesheet: ' + file);
    assets.set('/' + file, fileAsset(distribution, file).asset);
  }
  return { browser: '/' + entry, styles: styles.map((file) => '/' + file), assets };
}

function stylesheetPaths(value: unknown): string[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.some((file) => typeof file !== 'string'))
    throw new Error('Invalid browser styles');
  return value;
}

function locateBrowser(plugin: ProfileEntry, loaded: LoadedModule | undefined) {
  const { id, browser, browserSource, styles, stylesSource } = plugin;
  const explicit = typeof browser === 'string';
  const source = explicit ? resolveModule(browser, browserSource) : loaded?.url;
  if (!source) return;
  if (!source.startsWith('file:')) {
    if (explicit || record(loaded?.metadata).browser !== undefined)
      throw new Error('Browser assets require a local file');
    return;
  }
  const path = fileURLToPath(source);
  const packagePath = relativePath(distribution, path);
  const compiled = packagePath.startsWith('packages/');
  const { root, metadata: staticMetadata } = compiled
    ? { root: distribution, metadata: {} }
    : browserPackage(path);
  const metadata = { ...staticMetadata, ...record(loaded?.metadata) };
  const entry = explicit ? relativePath(root, path) : metadata.browser;
  if (
    entry === undefined &&
    metadata.browserDirectory === undefined &&
    metadata.browserStyles === undefined &&
    styles === undefined
  )
    return;
  if (typeof entry !== 'string') throw new Error('Expected a browser entry for its declared assets');
  const sheets =
    styles?.map((file) => relativePath(root, fileURLToPath(resolveModule(file, stylesSource)))) ??
    stylesheetPaths(metadata.browserStyles);
  if (compiled) return compiledAssets(entry, sheets ?? []);
  return readBrowserAssets(id, root, entry, metadata, sheets);
}

export function publicConfig(metadata: unknown): readonly string[] {
  const value = record(metadata).publicConfig;
  return Array.isArray(value) ? value.filter((field): field is string => typeof field === 'string') : [];
}

export function browserPublication(ctx: Context) {
  const ui: BrowserBootstrap['ui'] = [];
  const errors: [string, string][] = [];
  const assets = new Map<string, Asset>();
  const plugins = ctx.harnessProfile.settings.plugins;
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const paired = new Set(plugins.map(({ browserFor }) => browserFor));
  const loader = ctx.harnessLoader;
  for (const plugin of plugins) {
    const id = plugin.browserFor ?? plugin.id;
    if (plugin.disabled || plugin.browser === false || paired.has(plugin.id)) continue;
    const provider = byId.get(id)!;
    if (provider.disabled || provider.browser === false) continue;
    const entry = loader.get(plugin.id);
    if (plugin.module && !entry?.active) continue;
    const owner = loader.get(id);
    if (provider.module && !owner?.active) continue;
    try {
      const published = locateBrowser({ ...plugin, id }, entry?.module);
      if (!published) continue;
      const fields = publicConfig(owner?.module?.metadata);
      const config = owner
        ? Object.fromEntries(
            Object.entries(record(owner.fiber?.effectiveConfig)).filter(([key]) => fields.includes(key)),
          )
        : record(plugin.config);
      const wireConfig = JSON.parse(JSON.stringify(config)) as BrowserBootstrap['ui'][number]['config'];
      ui.push({
        id,
        browser: published.browser,
        styles: published.styles,
        config: wireConfig,
        live: provider.live,
      });
      for (const [url, asset] of published.assets) assets.set(url, asset);
    } catch (error) {
      errors.push([id, error instanceof Error ? error.message : String(error)]);
    }
  }
  const bootstrap: BrowserBootstrap = { ui };
  if (errors.length) bootstrap.errors = Object.fromEntries(errors);
  return { bootstrap, assets };
}
