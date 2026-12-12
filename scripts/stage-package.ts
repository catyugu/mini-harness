import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';
import { moduleReferences } from './module-references.ts';
import { resolveImports } from './resolve-imports.ts';
import { copyAssets } from './copy-assets.ts';
import { workspaceExport, workspacePackages } from './workspace.ts';

const workspace = workspacePackages();
const entries = await resolveImports(workspace);
const { imports, assets } = await copyAssets(workspace);

const { name, version, description, license, type, engines, dependencies, repository, keywords } = JSON.parse(
  readFileSync('package.json', 'utf8'),
);
const exports: Record<string, string | { types: string; default: string }> = {
  './profiles/*': './profiles/*',
};
function publish(specifier: string, directory: string, target: string, sdk = false) {
  if (Object.hasOwn(exports, specifier)) throw new Error('Duplicate installed export: ' + specifier);
  const path = directory + '/' + target.slice(2).replace(/\.tsx?$/, '.js');
  const output = './' + path;
  if (!existsSync(join('dist', output))) throw new Error('Missing staged export: ' + output);
  exports[specifier] =
    sdk && /\.tsx?$/.test(target)
      ? { types: './types/' + path.replace(/\.js$/, '.d.ts'), default: output }
      : output;
}

const packages = [...workspace.values()];
const pluginEntries = new Set(
  packages.flatMap(({ exports: entries = {} }) =>
    Object.keys(entries).filter((key) => key.startsWith('./plugin/')),
  ),
);
for (const { directory, exports: entries = {} } of packages) {
  const locale = Object.entries(entries).filter(([key]) => key.startsWith('./locale/'));
  for (const [key, target] of Object.entries(entries)) {
    const match = /^\.\/(plugin|sdk)\/(.+)$/.exec(key);
    if (!match) continue;
    const [, kind, alias] = match;
    const specifier = kind === 'plugin' ? './plugins/' + alias : './' + alias;
    publish(specifier, directory, target, kind === 'sdk');
    if (kind !== 'plugin' || key.endsWith('/metadata')) continue;
    const logical = key.endsWith('/client') ? key.slice(0, -'/client'.length) : key;
    if (logical !== key && pluginEntries.has(logical)) continue;
    for (const [resource, file] of locale)
      publish('./plugins/' + logical.slice('./plugin/'.length) + resource.slice(1), directory, file);
  }
}

for (const path of ['README.md', 'SECURITY.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'docs', 'profiles']) {
  cpSync(path, join('dist', path), { recursive: true });
}

const manifest = {
  name,
  version,
  description,
  license,
  type,
  bin: { 'mini-harness': './bin/mini-harness.js' },
  files: [
    'bin/',
    'browser-assets.json',
    'packages/',
    'profiles/',
    'vendor/',
    'types/vendor/',
    'types/packages/',
    'docs/',
    '!**/tests/**',
    '!packages/**/package.json',
    '!vendor/**/package.json',
    '!**/*.test.js',
    '!**/*.spec.js',
    '!docs/**/*.js',
    'SECURITY.md',
    'THIRD_PARTY_NOTICES.md',
  ],
  engines,
  dependencies,
  repository,
  keywords,
  exports,
};
writeFileSync('dist/package.json', JSON.stringify(manifest, null, 2) + '\n');

const boot = workspaceExport(workspace, '@mini-harness/ui-runtime/boot').target.replace(
  /\.ts$/,
  '.js',
);
const hostEntries = new Set(
  packages.flatMap(({ directory, exports: entries = {} }) =>
    Object.entries(entries)
      .filter(([key]) => key.startsWith('./plugin/') && !key.endsWith('/client'))
      .map(([, target]) => posix.join(directory, target.replace(/\.tsx?$/, '.js'))),
  ),
);
const modules = new Set<string>();
const resources = new Set(assets);
function include(file: string, importer = 'browser entry') {
  if (modules.has(file)) return;
  if (
    !/^(?:packages|vendor)\/.+\.js$/.test(file) ||
    /\/(?:tests|node_modules)\//.test(file) ||
    /\.(?:test|spec)\.js$/.test(file) ||
    hostEntries.has(file) ||
    !existsSync(join('dist', file))
  )
    throw new Error('Invalid browser module ' + file + ' imported by ' + importer);
  modules.add(file);
  const source = ts.createSourceFile(
    file,
    readFileSync(join('dist', file), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  for (const { literal, typeOnly } of moduleReferences(source)) {
    if (typeOnly) continue;
    const specifier = literal.text;
    const mapped = imports[specifier];
    if (mapped) include(mapped.slice(1), file);
    else if (specifier.startsWith('.')) include(posix.join(posix.dirname(file), specifier), file);
    else throw new Error('Unpublished browser import ' + specifier + ' in ' + file);
  }
  // Module-relative asset URLs declare public non-code resources, including icon directories.
  function visit(node: ts.Node) {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL') {
      const [path, base] = node.arguments ?? [];
      if (
        path &&
        ts.isStringLiteral(path) &&
        path.text.startsWith('./') &&
        base?.getText(source) === 'import.meta.url'
      ) {
        const target = posix.join(posix.dirname(file), path.text);
        if (!/^(?:packages|vendor)\//.test(target)) throw new Error('Invalid browser resource ' + target);
        if (path.text.endsWith('/')) {
          for (const asset of readdirSync(join('dist', target), { withFileTypes: true }))
            if (asset.isFile() && /\.(?:svg|woff2|png|webp|jpg)$/.test(asset.name))
              resources.add(posix.join(target, asset.name));
        } else if (/\.(?:svg|woff2|png|webp|jpg)$/.test(target)) {
          if (!existsSync(join('dist', target))) throw new Error('Missing browser resource ' + target);
          resources.add(target);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

include(boot);
for (const entry of Object.keys(entries)) include(entry);
for (const path of Object.values(imports)) include(path.slice(1));
// SDK entries of Client plugin packages are independently importable, even when no built-in view consumes them.
for (const { directory, exports: entries = {} } of packages) {
  if (!Object.keys(entries).some((key) => key.startsWith('./plugin/') && key.endsWith('/client'))) continue;
  for (const [key, target] of Object.entries(entries))
    if (key.startsWith('./sdk/')) include(posix.join(directory, target.replace(/\.tsx?$/, '.js')));
}
for (const [entry, styles] of Object.entries(entries))
  for (const style of styles)
    if (!style.endsWith('.css') || !existsSync(join('dist', style)))
      throw new Error('Missing stylesheet ' + style + ' for ' + entry);

const sdkImports = Object.fromEntries(
  Object.entries(exports).flatMap(([key, value]) => {
    const path = (typeof value === 'string' ? value : value.default).slice(2);
    return modules.has(path) ? [[name + key.slice(1), '/' + path]] : [];
  }),
);
writeFileSync(
  'dist/browser-assets.json',
  JSON.stringify({
    boot: '/' + boot,
    files: [...modules, ...resources].sort(),
    entries,
    imports: { ...sdkImports, ...imports },
  }),
);
