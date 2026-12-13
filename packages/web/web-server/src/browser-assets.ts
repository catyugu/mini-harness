import { Type, Check } from '@mini-harness/transport/endpoint';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync, type Stats } from 'node:fs';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveModule } from '@mini-harness/platform/modules';
import type { BrowserBootstrap } from '@mini-harness/transport/client-bootstrap';
import type { Context } from '@catyugu/mini-harness/cordis';
import { configurationFields } from '@mini-harness/platform/config';
import { profileEntries } from '@mini-harness/cordis-include/profile';

const distribution = realpathSync(fileURLToPath(new URL('../../../../', import.meta.url)));
export const publicRoot = join(distribution, 'public');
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

export function browserBuild(): {
  boot: string;
  styles: string[];
  imports: Record<string, string>;
  entries: Record<string, string[]>;
} {
  return JSON.parse(readFileSync(join(distribution, 'browser-assets.json'), 'utf8'));
}

function version(info: Stats) {
  return [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':');
}

export type PublishedAsset = { path: string; version: string };
export function matchesAsset(info: Stats, asset: PublishedAsset) {
  return version(info) === asset.version;
}

function packageBrowserRoot(entry: string) {
  let root = dirname(entry);
  while (!lstatSync(join(root, 'package.json'), { throwIfNoEntry: false })?.isFile()) {
    if (dirname(root) === root) throw new Error('Client export requires a package manifest');
    root = dirname(root);
  }
  return join(root, 'browser');
}

function publishableExternalAsset(extension: string) {
  return mimeTypes.has(extension) && !['.html', '.ico', '.webmanifest'].includes(extension);
}

function externalBuild(root: string) {
  const hash = createHash('sha256').update(root);
  const files = new Map<string, PublishedAsset>();
  function scan(directory: string, prefix: string) {
    if (!lstatSync(directory).isDirectory() || relative(directory, realpathSync(directory)))
      throw new Error('Invalid Client output directory');
    for (const name of readdirSync(directory).sort()) {
      if (!publicPath(name)) continue;
      const path = join(directory, name);
      const file = prefix + name;
      const info = lstatSync(path);
      if (info.isSymbolicLink()) throw new Error('Invalid Client asset: ' + file);
      if (info.isDirectory()) scan(path, file + '/');
      else if (publishableExternalAsset(extname(name))) {
        if (!info.isFile() || info.nlink !== 1) throw new Error('Invalid Client asset: ' + file);
        const revision = version(info);
        hash.update(JSON.stringify([file, revision]));
        files.set(file, { path, version: revision });
      }
    }
  }
  scan(root, '');
  const prefix = '/plugin-assets/' + hash.digest('hex').slice(0, 24) + '/';
  return { prefix, files };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

const clientEndpointsSchema = Type.Array(Type.Object({ method: Type.String(), path: Type.String() }));

export function browserPublication(ctx: Context, { entries }: ReturnType<typeof browserBuild>) {
  const ui: BrowserBootstrap['ui'] = [];
  const errors: [string, string][] = [];
  const assets = new Map<string, PublishedAsset>();
  const external = new Map<string, ReturnType<typeof externalBuild>>();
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
      const browser = record(entry.module.metadata).browser;
      if (browser === undefined) continue;
      if (typeof browser !== 'string' || !browser) throw new Error('Invalid browser module declaration');
      const client = resolveModule(
        browser,
        entry.module.url ? fileURLToPath(entry.module.url) : entry.options.source,
      );
      const path = fileURLToPath(client);
      const built = relative(distribution, path).split(sep).join('/');
      if (Object.hasOwn(entries, built)) {
        ui.push({ id, browser: '/' + built.slice('public/'.length), styles: entries[built]! });
        continue;
      }
      // Keep the leaf untouched so the publication scan can reject symlink entries.
      const local = join(realpathSync(dirname(path)), basename(path));
      if (relative(path, local)) throw new Error('Client export crosses a symlink');
      const root = packageBrowserRoot(local);
      const file = relative(root, local).split(sep).join('/');
      if (!publicPath(file) || !['.js', '.mjs'].includes(extname(file)))
        throw new Error('Client export must be JavaScript inside the browser output directory');
      let output = external.get(root);
      if (!output) {
        output = externalBuild(root);
        external.set(root, output);
      }
      const { prefix, files } = output;
      if (!files.has(file)) throw new Error('Missing Client export: ' + file);
      const css = file.slice(0, -extname(file).length) + '.css';
      ui.push({ id, browser: prefix + file, styles: files.has(css) ? [prefix + css] : [] });
      for (const [file, asset] of files) assets.set(prefix + file, asset);
    } catch (error) {
      errors.push([id, error instanceof Error ? error.message : String(error)]);
    }
  }
  const bootstrap: BrowserBootstrap = { ui, settings: Object.fromEntries(settings) };
  if (errors.length) bootstrap.errors = Object.fromEntries(errors);
  return { bootstrap, assets };
}
