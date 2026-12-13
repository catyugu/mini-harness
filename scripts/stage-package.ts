import { copyFileSync, cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveImports } from './resolve-imports.ts';
import { buildBrowser } from './build-browser.ts';
import { workspacePackages } from './workspace.ts';

const workspace = workspacePackages();
resolveImports(workspace);

const { name, version, description, license, type, engines, dependencies, repository, keywords } = JSON.parse(
  readFileSync('package.json', 'utf8'),
);
const browser = await buildBrowser(workspace, name);
for (const { directory } of workspace.values()) {
  const locale = join(directory, 'locale');
  if (existsSync(locale)) cpSync(locale, join('dist', locale), { recursive: true });
  const notices = directory.startsWith('vendor/')
    ? ['LICENSE', 'README.md']
    : ['LICENSE', 'THIRD_PARTY_NOTICES.md'];
  for (const notice of notices) {
    const source = join(directory, notice);
    if (existsSync(source)) copyFileSync(source, join('dist', source));
  }
}
const exports: Record<string, string | { types: string; browser?: string; default?: string }> = {
  './profiles/*': './profiles/*',
};
function publish(specifier: string, directory: string, target: string, sdk = false) {
  if (Object.hasOwn(exports, specifier)) throw new Error('Duplicate installed export: ' + specifier);
  const path = directory + '/' + target.slice(2).replace(/\.tsx?$/, '.js');
  const output = './' + path;
  if (!existsSync(join('dist', output))) throw new Error('Missing staged export: ' + output);
  if (!/\.tsx?$/.test(target)) {
    exports[specifier] = output;
    return;
  }
  const client = browser.clients.get(specifier);
  const types = './types/' + path.replace(/\.js$/, '.d.ts');
  const url = browser.imports[name + specifier.slice(1)];
  exports[specifier] = {
    types,
    ...(url === undefined ? {} : { browser: './public' + url }),
    ...(client
      ? { default: './' + client.file }
      : sdk && directory.startsWith('packages/client/')
        ? {}
        : { default: output }),
  };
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
    publish(specifier, directory, typeof target === 'string' ? target : target.browser, kind === 'sdk');
    if (kind !== 'plugin' || key.endsWith('/metadata')) continue;
    const logical = key.endsWith('/client') ? key.slice(0, -'/client'.length) : key;
    if (logical !== key && pluginEntries.has(logical)) continue;
    for (const [resource, file] of locale)
      if (typeof file === 'string')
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
    'browser-licenses/',
    'public/',
    'packages/',
    'profiles/',
    'vendor/',
    'types/vendor/',
    'types/packages/',
    'docs/',
    '!**/tests/**',
    '!packages/**/package.json',
    '!packages/client/**/src/browser/**',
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
