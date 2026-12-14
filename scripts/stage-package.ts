import { copyFileSync, cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { buildWeb } from '../apps/web/build.ts';
import { installedAddress, resolveImports, workspacePackages } from '@mini-harness/build/assembly';

const workspace = workspacePackages();

const { name, version, description, license, type, engines, dependencies, repository, keywords } = JSON.parse(
  readFileSync('package.json', 'utf8'),
);
resolveImports('dist', name, workspace);
const browser = await buildWeb(workspace, name);
for (const { directory, exports } of workspace.values()) {
  for (const entry of Object.values(exports ?? {})) {
    const target = typeof entry === 'string' ? entry : entry.default;
    if (/\.tsx?$/.test(target)) continue;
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
};
function publish(specifier: string, directory: string, target: string) {
  if (Object.hasOwn(exports, specifier)) throw new Error('Duplicate installed export: ' + specifier);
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
  const frontend = browser.frontendExports.get(address);
  exports[specifier] = {
    types,
    ...(url === undefined ? {} : { browser: './' + url }),
    default: frontend === undefined ? output : './' + frontend,
  };
}

for (const { name: owner, directory, exports: entries = {} } of workspace.values()) {
  for (const [key, entry] of Object.entries(entries)) {
    publish(installedAddress(owner, key), directory, typeof entry === 'string' ? entry : entry.default);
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
    posix.dirname(browser.shell) + '/',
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
