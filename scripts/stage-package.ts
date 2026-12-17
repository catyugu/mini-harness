import { copyFileSync, cpSync, existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix, resolve, sep } from 'node:path';
import { marked } from 'marked';
import { buildBrowser } from './build-browser.ts';
import { writeReference } from './reference.ts';
import {
  entryTarget,
  installedAddress,
  resolveImports,
  workspacePackages,
} from '@mini-harness/package-assembly';

const workspace = workspacePackages();

const { name, version, description, license, type, engines, dependencies, repository, keywords } = JSON.parse(
  readFileSync('package.json', 'utf8'),
);
resolveImports('dist', name, workspace);
const inputs: Record<string, string> = {};
const entries = [];
for (const { name: owner, directory, exports = {}, files = [] } of workspace.values()) {
  for (const [key, entry] of Object.entries(exports)) {
    const specifier = installedAddress(owner, key);
    const address = name + specifier.slice(1);
    const frontend = key === './frontend/browser';
    const browserTarget = entryTarget(entry, 'browser');
    const target = frontend
      ? browserTarget
      : (entryTarget(entry, 'node') ?? browserTarget ?? (typeof entry !== 'string' && entry.types));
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
  for (const asset of files) {
    const source = join(directory, asset);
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

for (const path of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'examples', 'profiles']) {
  cpSync(path, join('dist', path), {
    recursive: true,
    filter: (file) => !file.endsWith('.i18n.yaml') && !/[/\\](?:node_modules|dist)$/.test(file),
  });
}

// Keep package guides independent of the layout of executable modules. Project
// links from the checkout into the published tree without rewriting code samples.
const publish = (file: string) => (file.startsWith('packages/') ? 'docs/' + file : file);
for (const source of globSync(
  ['README*.md', 'SECURITY*.md', 'docs/**/*.md', 'packages/**/README*.md', 'examples/**/*.md'],
  {
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      'docs/{AGENTS,conventions,development}*.md',
      'docs/{code-style,core-guidelines}/**',
    ],
  },
)) {
  const file = source.split(sep).join('/');
  const output = publish(file);
  let body = readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
  marked.walkTokens(marked.lexer(body), (token) => {
    if (token.type !== 'link' && token.type !== 'image') return;
    const [path] = token.href.split('#');
    if (!path || /^(?:\w+:|\/\/)/.test(path)) return;
    const target = publish(posix.join(posix.dirname(file), path));
    const href = posix.relative(posix.dirname(output), target);
    if (href !== path) body = body.replaceAll(token.raw, token.raw.replace('](' + path, '](' + href));
  });
  mkdirSync(join('dist', posix.dirname(output)), { recursive: true });
  writeFileSync(join('dist', output), body);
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
    'README.md',
    'README.zh.md',
    'SECURITY.md',
    'SECURITY.zh.md',
    'THIRD_PARTY_NOTICES.md',
  ],
  engines,
  dependencies,
  repository,
  keywords,
  exports,
};
writeFileSync('dist/package.json', JSON.stringify(manifest, null, 2) + '\n');
writeReference(
  'dist',
  new Map(
    entries
      .filter(({ directory }) => directory.startsWith('packages/'))
      .map(({ specifier, directory }) => [specifier, resolve('dist/types', directory)]),
  ),
);
