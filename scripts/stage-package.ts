import { copyFileSync, cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildBrowser } from './build-browser.ts';
import {
  entryTarget,
  installedAddress,
  resolveImports,
  workspacePackages,
  type WorkspaceEntry,
} from '@mini-harness/build/assembly';

const workspace = workspacePackages();

const { name, version, description, license, type, engines, dependencies, repository, keywords } = JSON.parse(
  readFileSync('package.json', 'utf8'),
);
resolveImports('dist', name, workspace);
const browser = await buildBrowser(workspace, name);
for (const { directory, exports } of workspace.values()) {
  for (const entry of Object.values(exports ?? {})) {
    for (const target of new Set(typeof entry === 'string' ? [entry] : Object.values(entry))) {
      if (/\.tsx?$/.test(target)) continue;
      const source = join(directory, target);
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
const exports: Record<string, string | { types: string; browser?: string; node?: string; default?: string }> =
  {
    './package.json': './package.json',
    './profiles/*': './profiles/*',
  };
function publish(specifier: string, directory: string, entry: WorkspaceEntry) {
  if (Object.hasOwn(exports, specifier)) throw new Error('Duplicate installed export: ' + specifier);
  const address = name + specifier.slice(1);
  const frontend = browser.frontendExports.get(address);
  const target =
    frontend === undefined
      ? (entryTarget(entry, 'node') ?? entryTarget(entry, 'browser'))
      : entryTarget(entry, 'browser');
  if (!target) throw new Error('Missing workspace target: ' + address);
  function staged(source: string) {
    const output = './' + directory + '/' + source.slice(2).replace(/\.tsx?$/, '.js');
    if (!existsSync(join('dist', output))) throw new Error('Missing staged export: ' + output);
    return output;
  }
  if (!/\.tsx?$/.test(target)) {
    exports[specifier] = staged(target);
    return;
  }
  const declaration = typeof entry === 'string' ? target : (entry.types ?? target);
  const types = './types/' + directory + '/' + declaration.slice(2).replace(/\.tsx?$/, '.d.ts');
  if (frontend !== undefined) {
    exports[specifier] = { types, browser: './' + frontend };
    return;
  }
  if (typeof entry === 'string') {
    exports[specifier] = { types, default: staged(entry) };
    return;
  }
  const published = { types } as { types: string; browser?: string; node?: string; default?: string };
  for (const [condition, source] of Object.entries(entry)) {
    if (condition === 'types') continue;
    if (condition === 'browser') {
      const url = browser.imports.get(address);
      if (!url) throw new Error('Missing browser library: ' + address);
      published.browser = './' + url;
    } else if (condition === 'node' || condition === 'default') {
      published[condition] = staged(source);
    }
  }
  exports[specifier] = published;
}

for (const { name: owner, directory, exports: entries = {} } of workspace.values()) {
  for (const [key, entry] of Object.entries(entries)) {
    publish(installedAddress(owner, key), directory, entry);
  }
}

for (const path of ['README.md', 'SECURITY.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'docs', 'profiles']) {
  cpSync(path, join('dist', path), { recursive: true });
}

// Test sources resolve the staged package's own exports. Keep the independent package scopes in docs/.
for (const project of readdirSync('docs/examples', { withFileTypes: true })) {
  if (!project.isDirectory()) continue;
  const source = join('docs/examples', project.name, 'src');
  cpSync(source, join('dist/test/example-sources', project.name), { recursive: true });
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
    browser.resources + '/',
    'browser-licenses/',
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
