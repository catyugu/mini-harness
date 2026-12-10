import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function writePlugin(directory: string, id: string, descriptor: object, source: string) {
  const folder = join(directory, id);
  mkdirSync(folder);
  writeFileSync(join(folder, 'plugin.json'), JSON.stringify(descriptor));
  writeFileSync(join(folder, 'plugin.js'), source);
  return folder;
}

/** Install a local browser fixture as an ordinary package with a separate Client export. */
export function installClientFixture(
  paths: { home: string; plugins: string },
  name: string,
  host = 'plugin.js',
) {
  const folder = join(paths.plugins, name);
  if (!existsSync(join(folder, host))) writeFileSync(join(folder, host), 'export function apply() {}');
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify({
      name,
      type: 'module',
      exports: { '.': './' + host, './client': './web.js' },
    }),
  );
  const target = join(paths.home, 'profiles', 'web', 'node_modules', name);
  mkdirSync(target, { recursive: true });
  cpSync(folder, target, { recursive: true });
}
