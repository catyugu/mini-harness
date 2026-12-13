import { copyFileSync, cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildWeb } from './build-web.ts';
import { installedAddress, resolveImports, workspacePackages } from '@mini-harness/build/assembly';

const workspace = workspacePackages();

const { name, version, description, license, type, engines, dependencies, repository, keywords } = JSON.parse(
  readFileSync('package.json', 'utf8'),
);
resolveImports('dist', name, workspace);
const browser = await buildWeb(workspace, name);
for (const { name: owner, directory, exports } of workspace.values()) {
  for (const [key, target] of Object.entries(exports ?? {})) {
    if (/\.tsx?$/.test(target) || browser.resources.has(installedAddress(owner, key))) continue;
    const source = join(directory, target);
    cpSync(source, join('dist', source), { recursive: true });
  }
  const notices = directory.startsWith('vendor/')
    ? ['LICENSE', 'README.md']
    : ['LICENSE', 'THIRD_PARTY_NOTICES.md'];
  for (const notice of notices) {
    const source = join(directory, notice);
    if (existsSync(source)) copyFileSync(source, join('dist', source));
  }
}
const exports: Record<string, string | { types: string; browser?: string; default?: string }> = {
  './package.json': './package.json',
  './profiles/*': './profiles/*',
  './web-app/shell': './' + browser.shell,
  './web-app/manifest': './' + browser.manifest,
};
function publish(specifier: string, directory: string, target: string) {
  if (Object.hasOwn(exports, specifier)) throw new Error('Duplicate installed export: ' + specifier);
  const resource = browser.resources.get(specifier);
  if (resource !== undefined) {
    exports[specifier] = './' + resource;
    return;
  }
  const path = directory + '/' + target.slice(2).replace(/\.tsx?$/, '.js');
  const output = './' + path;
  if (!existsSync(join('dist', output))) throw new Error('Missing staged export: ' + output);
  if (!/\.tsx?$/.test(target)) {
    exports[specifier] = output;
    return;
  }
  const types = './types/' + path.replace(/\.js$/, '.d.ts');
  const address = name + specifier.slice(1);
  const url = browser.imports.get(address);
  exports[specifier] = {
    types,
    ...(url === undefined ? {} : { browser: './' + url }),
    default: output,
  };
}

for (const { name: owner, directory, exports: entries = {} } of workspace.values()) {
  for (const [key, target] of Object.entries(entries)) {
    publish(installedAddress(owner, key), directory, target);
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
    'apps/web/shell/',
    'apps/web/libraries/',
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
