import { globSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { parse } from 'yaml';

export interface WorkspaceManifest {
  name: string;
  exports?: Record<string, string>;
  dependencies?: Record<string, string>;
}

export function readManifest(file: string): WorkspaceManifest {
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function workspacePackages(cwd = '.') {
  const { packages }: { packages: string[] } = parse(
    readFileSync(posix.join(cwd, 'pnpm-workspace.yaml'), 'utf8'),
  );
  const manifests = globSync(
    packages.map((pattern) => pattern + '/package.json'),
    {
      cwd,
      exclude: ['**/node_modules', '**/node_modules/**'],
    },
  )
    .map((file) => file.replaceAll('\\', '/'))
    .sort();
  const workspace = new Map<string, WorkspaceManifest & { directory: string }>();
  const addresses = new Set<string>();
  for (const file of manifests) {
    const manifest = readManifest(posix.join(cwd, file));
    if (workspace.has(manifest.name)) throw new Error('Duplicate workspace package: ' + manifest.name);
    for (const key of Object.keys(manifest.exports ?? {})) {
      const address = installedAddress(manifest.name, key);
      if (addresses.has(address)) throw new Error('Duplicate installed export: ' + address);
      addresses.add(address);
    }
    workspace.set(manifest.name, { ...manifest, directory: posix.dirname(file) });
  }
  return workspace;
}

export function workspaceExport(workspace: ReturnType<typeof workspacePackages>, specifier: string) {
  const parts = specifier.split('/');
  const packageLength = specifier.startsWith('@') ? 2 : 1;
  const owner = parts.slice(0, packageLength).join('/');
  const manifest = workspace.get(owner);
  const subpath = parts.slice(packageLength);
  const key = subpath.length ? './' + subpath.join('/') : '.';
  const target = manifest?.exports?.[key];
  if (!manifest || !target) throw new Error('Missing workspace export: ' + specifier);
  return {
    owner,
    key,
    target: posix.join(manifest.directory, target),
  };
}

export function installedAddress(name: string, key: string) {
  return './' + name.slice(name.indexOf('/') + 1) + (key === '.' ? '' : key.slice(1));
}
