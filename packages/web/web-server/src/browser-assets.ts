import { Type, Check } from '@mini-harness/transport/endpoint';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync, type Stats } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveModule } from '@mini-harness/platform/modules';
import type { BrowserBootstrap } from '@mini-harness/transport/client-bootstrap';
import type { Context } from '@catyugu/mini-harness/cordis';
import { configurationFields } from '@mini-harness/platform/config';
import { profileEntries } from '@mini-harness/cordis-include/profile';

export const publicRoot = realpathSync(fileURLToPath(new URL('../public/', import.meta.url)));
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

function publishTree(root: string) {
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
      else if (publishableAsset(extname(name))) {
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

function assetUrl(output: ReturnType<typeof publishTree>, file: string, extensions: readonly string[]) {
  if (!publicPath(file) || !extensions.includes(extname(file)) || !output.files.has(file))
    throw new Error('Missing or invalid browser asset: ' + file);
  return output.prefix + file;
}

const scriptExtensions = ['.js', '.mjs'];

export function browserBuild() {
  const file = fileURLToPath(new URL('../bundles/browser-assets.json', import.meta.url));
  const root = dirname(file);
  const output = publishTree(root);
  const build: { boot: string; styles: string[]; imports: Record<string, string> } = JSON.parse(
    readFileSync(file, 'utf8'),
  );
  return {
    root,
    output,
    boot: assetUrl(output, build.boot, scriptExtensions),
    styles: build.styles.map((style) => assetUrl(output, style, ['.css'])),
    imports: Object.fromEntries(
      Object.entries(build.imports).map(([name, module]) => [
        name,
        assetUrl(output, module, scriptExtensions),
      ]),
    ),
  };
}

const contributionSchema = Type.Object({
  module: Type.String(),
  styles: Type.Array(Type.String()),
});

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

const clientEndpointsSchema = Type.Array(Type.Object({ method: Type.String(), path: Type.String() }));

export function browserPublication(ctx: Context, build: ReturnType<typeof browserBuild>) {
  const ui: BrowserBootstrap['ui'] = [];
  const errors: [string, string][] = [];
  const roots = new Map([[build.root, build.output]]);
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
      const info = lstatSync(path);
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        relative(path, realpathSync(path)) ||
        extname(path) !== '.json'
      )
        throw new Error('Invalid browser resource declaration');
      const contribution: unknown = JSON.parse(readFileSync(path, 'utf8'));
      if (!Check(contributionSchema, contribution)) throw new Error('Invalid browser resource declaration');
      const root = dirname(path);
      const output = roots.get(root) ?? publishTree(root);
      ui.push({
        id,
        browser: assetUrl(output, contribution.module, scriptExtensions),
        styles: contribution.styles.map((style) => assetUrl(output, style, ['.css'])),
      });
      roots.set(root, output);
    } catch (error) {
      errors.push([id, error instanceof Error ? error.message : String(error)]);
    }
  }
  const bootstrap: BrowserBootstrap = { ui, settings: Object.fromEntries(settings) };
  if (errors.length) bootstrap.errors = Object.fromEntries(errors);
  const assets = new Map<string, PublishedAsset>();
  for (const { prefix, files } of roots.values())
    for (const [file, asset] of files) assets.set(prefix + file, asset);
  return { bootstrap, assets };
}
