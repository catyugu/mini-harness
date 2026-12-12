import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { workspacePackages } from './workspace.ts';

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

const workspace = [...workspacePackages().values()];
const pluginEntries = new Set(
  workspace.flatMap(({ exports: entries = {} }) =>
    Object.keys(entries).filter((key) => key.startsWith('./plugin/')),
  ),
);
for (const { directory, exports: entries = {} } of workspace) {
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
