import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { name, version, description, license, type, engines, dependencies, repository, keywords } = JSON.parse(
  readFileSync('package.json', 'utf8'),
);
const exports: Record<string, string | { types: string; default: string }> = {
  './profiles/*': './profiles/*',
};
for (const area of ['packages', 'vendor']) {
  for (const owner of readdirSync(area, { withFileTypes: true })) {
    if (!owner.isDirectory()) continue;
    const directory = area + '/' + owner.name;
    const manifest: { exports?: Record<string, string> } = JSON.parse(
      readFileSync(join(directory, 'package.json'), 'utf8'),
    );
    for (const [key, target] of Object.entries(manifest.exports ?? {})) {
      const match = /^\.\/(plugin|sdk)\/(.+)$/.exec(key);
      if (!match) continue;
      const [, kind, alias] = match;
      const specifier = kind === 'plugin' ? './plugins/' + alias : './' + alias;
      if (Object.hasOwn(exports, specifier)) throw new Error('Duplicate installed export: ' + specifier);
      const path = directory + '/' + target.slice(2, -3);
      const js = './' + path + '.js';
      if (!existsSync(join('dist', js))) throw new Error('Missing compiled export: ' + js);
      exports[specifier] = kind === 'plugin' ? js : { types: './types/' + path + '.d.ts', default: js };
    }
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
