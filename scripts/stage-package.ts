import { copyFileSync, cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildBrowser } from './build-browser.ts';
import { writeReference } from './reference.ts';
import {
  entryTarget,
  installedAddress,
  resolveImports,
  workspacePackages,
} from '@mini-harness/build/assembly';

const workspace = workspacePackages();

const { name, version, description, license, type, engines, dependencies, repository, keywords } = JSON.parse(
  readFileSync('package.json', 'utf8'),
);
resolveImports('dist', name, workspace);
const inputs: Record<string, string> = {};
const entries = [];
for (const { name: owner, directory, exports = {} } of workspace.values()) {
  for (const [key, entry] of Object.entries(exports)) {
    const specifier = installedAddress(owner, key);
    const address = name + specifier.slice(1);
    const frontend = key === './frontend/browser' || key.startsWith('./frontend/browser/');
    const browserTarget = entryTarget(entry, 'browser');
    const target = frontend ? browserTarget : (entryTarget(entry, 'node') ?? browserTarget);
    if (!target) throw new Error('Missing workspace target: ' + address);
    if (frontend || (typeof entry !== 'string' && entry.browser)) {
      if (!browserTarget) throw new Error('Missing browser target: ' + address);
      inputs[address] = resolve(directory, browserTarget);
    }
    entries.push({ specifier, address, directory, entry, target, frontend });
    for (const resource of new Set(typeof entry === 'string' ? [entry] : Object.values(entry))) {
      if (/\.tsx?$/.test(resource)) continue;
      const source = join(directory, resource);
      cpSync(source, join('dist', source), { recursive: true });
    }
  }
  const notices = directory.startsWith('vendor/')
    ? ['LICENSE', 'README.md']
    : ['LICENSE', 'THIRD_PARTY_NOTICES.md'];
  for (const notice of notices) {
    const source = join(directory, notice);
    if (existsSync(source)) copyFileSync(source, join('dist', source));
  }
}
const browser = await buildBrowser(inputs, workspace.get('@mini-harness/ui-primitives')!.directory);
const exports: Record<string, string | { types: string; browser?: string; node?: string; default?: string }> =
  {
    './package.json': './package.json',
    './profiles/*': './profiles/*',
  };
for (const { specifier, address, directory, entry, target, frontend } of entries) {
  if (Object.hasOwn(exports, specifier)) throw new Error('Duplicate installed export: ' + specifier);
  const browserFile = () => browser.files.get(address)!;
  function staged(source: string) {
    const output = './' + directory + '/' + source.slice(2).replace(/\.tsx?$/, '.js');
    if (!existsSync(join('dist', output))) throw new Error('Missing staged export: ' + output);
    return output;
  }
  if (!/\.tsx?$/.test(target)) {
    exports[specifier] = staged(target);
    continue;
  }
  const declaration = typeof entry === 'string' ? target : (entry.types ?? target);
  const types = './types/' + directory + '/' + declaration.slice(2).replace(/\.tsx?$/, '.d.ts');
  if (frontend) {
    exports[specifier] = { types, browser: './' + browserFile() };
    continue;
  }
  if (typeof entry === 'string') {
    exports[specifier] = { types, default: staged(entry) };
    continue;
  }
  const published = { types } as { types: string; browser?: string; node?: string; default?: string };
  for (const [condition, source] of Object.entries(entry)) {
    if (condition === 'types') continue;
    if (condition === 'browser') {
      published.browser = './' + browserFile();
    } else if (condition === 'node' || condition === 'default') {
      published[condition] = staged(source);
    }
  }
  exports[specifier] = published;
}

for (const path of [
  'README.md',
  'SECURITY.md',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'docs',
  'examples',
  'profiles',
]) {
  cpSync(path, join('dist', path), {
    recursive: true,
    filter: (file) => !file.endsWith('.i18n.yaml') && !/[/\\](?:node_modules|dist)$/.test(file),
  });
}

for (const { directory } of workspace.values()) {
  if (directory.startsWith('vendor/') || !existsSync(join(directory, 'README.zh.md'))) continue;
  for (const file of ['README.md', 'README.zh.md'])
    cpSync(join(directory, file), join('dist/docs', directory, file));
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
    browser.root + '/',
    'browser-licenses/',
    'packages/',
    'profiles/',
    'vendor/',
    'types/vendor/',
    'types/packages/',
    'docs/',
    'examples/',
    '!**/tests/**',
    '!packages/**/package.json',
    '!vendor/**/package.json',
    '!**/*.test.js',
    '!**/*.spec.js',
    '!docs/**/*.js',
    '!examples/**/*.js',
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
writeReference('dist');
