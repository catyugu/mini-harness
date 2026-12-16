import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { syncDirectory } from '@mini-harness/platform/json';
import { sessionIdPattern } from '@mini-harness/sessions/persistence';
import type { Identity } from './catalog.ts';

/** Validate each component before descending or creating anything below it. */
export function storageDirectory(
  home: string,
  group: 'sessions' | 'attachments',
  key: string,
  create: boolean,
) {
  let parent = home;
  for (const name of [group, key]) {
    const path = join(parent, name);
    if (create && mkdirSync(path, { recursive: true, mode: 0o700 })) syncDirectory(parent);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) return;
    if (!info.isDirectory() || relative(join(realpathSync(parent), name), realpathSync(path)))
      throw new Error('Directory outside managed storage');
    parent = path;
  }
  return parent;
}

export function storedFile(directory: string, name: string) {
  const file = join(directory, name);
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isFile() || info.nlink !== 1 || relative(join(realpathSync(directory), name), realpathSync(file)))
    throw new Error('File outside managed storage');
  return file;
}

export function nativeFile(home: string, { id, workspaceId }: Identity, create = false) {
  if (!sessionIdPattern.test(id)) throw new Error('Invalid conversation ID');
  if (workspaceId !== null && !/^[a-f0-9]{32}$/.test(workspaceId))
    throw new Error('Invalid workspace identity');
  const directory = storageDirectory(home, 'sessions', workspaceId?.slice(0, 16) ?? 'unbound', create);
  if (!directory) return;
  const name = id + '.jsonl';
  return storedFile(directory, name) ?? (create ? join(directory, name) : undefined);
}
