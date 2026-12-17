import { cpSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function writePlugin(directory: string, id: string, source: string, dependencies: string[] = []) {
  const folder = join(directory, id);
  mkdirSync(folder);
  if (dependencies.length) mkdirSync(join(folder, 'node_modules'));
  for (const name of dependencies)
    symlinkSync(resolve('node_modules', name), join(folder, 'node_modules', name), 'junction');
  writeFileSync(join(folder, 'plugin.js'), source);
  return folder;
}

export function writeClientFixture(folder: string, source: string) {
  const directory = join(folder, 'browser');
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'browser.js'), source);
}

/** Install a local browser fixture as an ordinary package with a separate Browser Frontend export. */
export function installClientFixture(
  paths: { home: string; plugins: string },
  name: string,
  host = 'plugin.js',
  styles: string[] = [],
  outDir = 'browser',
) {
  const folder = join(paths.plugins, name);
  const manifest = join(folder, outDir, 'manifest.json');
  if (!existsSync(manifest)) {
    writeFileSync(
      manifest,
      JSON.stringify({ 'browser.js': { file: 'browser.js', isEntry: true, css: styles } }),
    );
  }
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify({
      name,
      type: 'module',
      exports: {
        ...(existsSync(join(folder, host)) ? { '.': './' + host } : {}),
        './frontend/browser': { browser: './' + outDir + '/browser.js' },
      },
    }),
  );
  const target = join(paths.home, 'profiles', 'web', 'node_modules', name);
  mkdirSync(target, { recursive: true });
  cpSync(folder, target, { recursive: true });
}
