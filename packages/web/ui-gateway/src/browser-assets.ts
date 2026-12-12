import { Type, Check } from '@mini-harness/transport/endpoint';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPluginPackage, resolveModule } from '@mini-harness/platform/modules';
import type { BrowserBootstrap } from '@mini-harness/transport/client-bootstrap';
import type { Context, EntryOptions, LoadedModule } from '@catyugu/mini-harness/cordis';
import { configurationFields } from '@mini-harness/plugin-api/config-schema';
import { profileEntries } from '@mini-harness/plugin-api/configuration';

export interface Asset {
  path: string;
  mime: string;
}

function localPath(url: string) {
  const path = fileURLToPath(url);
  return join(realpathSync(dirname(path)), basename(path));
}

const baseProfile = localPath(import.meta.resolve('@catyugu/mini-harness/profiles/base.patch.yml'));
export const distribution = dirname(dirname(baseProfile));
export const distributionManifest = join(distribution, 'package.json');
// Canonical Client roots and shared configuration roots are browser-safe; other Host roots are not.
export const compiledBrowserPath =
  /^packages\/(?:(?:(?!src\/)[^/]+\/)+src\/(?:browser|shared)\/|(?:client\/[^/]+|conversation\/sending-mode|model\/models|subagents|system\/terminal)\/src\/index\.js$)/;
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

function compiledAssets(entry: string) {
  if (
    !publicPath(entry) ||
    !compiledBrowserPath.test(entry) ||
    extname(entry) !== '.js' ||
    /\.(?:test|spec)\.js$/.test(entry)
  )
    throw new Error('Invalid compiled browser entry: ' + entry);
  fileAsset(distribution, entry);
  const manifest = join(distribution, entry + '.styles.json');
  const styles = lstatSync(manifest, { throwIfNoEntry: false })
    ? (JSON.parse(readFileSync(manifest, 'utf8')) as string[])
    : [];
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

function clientExport({ name, source }: EntryOptions) {
  if (name.startsWith('.') || isAbsolute(name) || name.includes(':')) return;
  try {
    return resolveModule(name + '/client', source);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED' && code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }
}

function locateBrowser(options: EntryOptions, loaded: LoadedModule) {
  const client = clientExport(options);
  if (!client) return;
  if (!client.startsWith('file:')) throw new Error('Client assets require a local file');
  const path = localPath(client);
  const packagePath = relativePath(distribution, path);
  if (packagePath.startsWith('packages/')) return compiledAssets(packagePath);
  const { root, metadata: staticMetadata } = readPluginPackage(path);
  const metadata = { ...staticMetadata, ...record(loaded.metadata) };
  return readBrowserAssets(
    options.id,
    root,
    relativePath(root, path),
    metadata,
    stylesheetPaths(metadata.browserStyles),
  );
}

export function browserPublication(ctx: Context) {
  const ui: BrowserBootstrap['ui'] = [];
  const errors: [string, string][] = [];
  const assets = new Map<string, Asset>();
  const loader = ctx.harnessLoader;
  const settings = new Map<string, BrowserBootstrap['settings'][string]>();
  for (const { id, declaration } of profileEntries(ctx.harnessProfile.settings.plugins)) {
    const entry = loader.get(id);
    if (!entry?.active || !entry.module) continue;
    try {
      const schema = entry.module.plugin.Config;
      const jsonSchema = schema && 'jsonSchema' in schema ? schema.jsonSchema : undefined;
      const fields = configurationFields(jsonSchema);
      const target = record(jsonSchema)['x-config-target'] === 'home' ? 'home' : 'profile';
      if (entry.module.plugin.Config && fields.length) {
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
        const routeList = Type.Array(Type.Object({ method: Type.String(), path: Type.String() }));
        if (!Check(routeList, requiredRoutes)) throw new Error('Invalid Client endpoint requirements');
        if (!requiredRoutes.every(({ method, path }) => ctx.harnessRoutes.has(method, path))) continue;
      }
      const published = locateBrowser(entry.options, entry.module);
      if (!published) continue;
      ui.push({ id, browser: published.browser, styles: published.styles });
      for (const [url, asset] of published.assets) assets.set(url, asset);
    } catch (error) {
      errors.push([id, error instanceof Error ? error.message : String(error)]);
    }
  }
  const bootstrap: BrowserBootstrap = { ui, settings: Object.fromEntries(settings) };
  if (errors.length) bootstrap.errors = Object.fromEntries(errors);
  return { bootstrap, assets };
}
