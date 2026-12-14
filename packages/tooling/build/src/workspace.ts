import { globSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { parse } from 'yaml';

export type WorkspaceEntry = string | Partial<Record<'types' | 'browser' | 'node' | 'default', string>>;

export interface WorkspaceManifest {
  name: string;
  exports?: Record<string, WorkspaceEntry>;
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
  for (const file of manifests) {
    const manifest = readManifest(posix.join(cwd, file));
    if (workspace.has(manifest.name)) throw new Error('Duplicate workspace package: ' + manifest.name);
    workspace.set(manifest.name, { ...manifest, directory: posix.dirname(file) });
  }
  return workspace;
}

export function entryTarget(entry: WorkspaceEntry, environment: 'node' | 'browser') {
  if (typeof entry === 'string') return entry;
  return Object.entries(entry).find(
    ([condition]) => condition === environment || condition === 'default',
  )?.[1];
}

export function workspaceExport(workspace: ReturnType<typeof workspacePackages>, specifier: string) {
  const parts = specifier.split('/');
  const packageLength = specifier.startsWith('@') ? 2 : 1;
  const owner = parts.slice(0, packageLength).join('/');
  const manifest = workspace.get(owner);
  const subpath = parts.slice(packageLength);
  const key = subpath.length ? './' + subpath.join('/') : '.';
  const entry = manifest?.exports?.[key];
  const target = entry && (entryTarget(entry, 'node') ?? entryTarget(entry, 'browser'));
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
