import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function writePlugin(directory: string, id: string, source: string) {
  const folder = join(directory, id);
  mkdirSync(folder);
  writeFileSync(join(folder, 'plugin.js'), source);
  return folder;
}

export function writeClientFixture(folder: string, source: string) {
  const directory = join(folder, 'browser');
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'web.js'), source);
}

/** Install a local browser fixture as an ordinary package with a separate Client export. */
export function installClientFixture(
  paths: { home: string; plugins: string },
  name: string,
  host = 'plugin.js',
  styles: string[] = [],
  outDir = 'browser',
) {
  const folder = join(paths.plugins, name);
  if (!existsSync(join(folder, host))) writeFileSync(join(folder, host), 'export function apply() {}');
  if (!readFileSync(join(folder, host), 'utf8').includes('export const metadata'))
    appendFileSync(
      join(folder, host),
      `\nexport const metadata = { browser: ${JSON.stringify({ manifest: name + '/client', entry: 'web.js' })} };\n`,
    );
  const manifest = join(folder, outDir, 'manifest.json');
  if (!existsSync(manifest)) {
    writeFileSync(manifest, JSON.stringify({ 'web.js': { file: 'web.js', isEntry: true, css: styles } }));
  }
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify({
      name,
      type: 'module',
      exports: { '.': './' + host, './client': './' + outDir + '/manifest.json' },
    }),
  );
  const target = join(paths.home, 'profiles', 'web', 'node_modules', name);
  mkdirSync(target, { recursive: true });
  cpSync(folder, target, { recursive: true });
}
