import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { syncDirectory } from '@mini-harness/platform/json';
import { basename, dirname, join, relative } from 'node:path';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import type { SessionRecord } from '@mini-harness/sessions/persistence';

export const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

function sessionDirectory(paths: Paths, workspaceId: string | null, create = true) {
  if (workspaceId !== null && !/^[a-f0-9]{32}$/.test(workspaceId))
    throw new Error('Invalid workspace identity');
  const expected = join(paths.home, 'sessions', workspaceId?.slice(0, 16) ?? 'unbound');
  const created = create && mkdirSync(expected, { recursive: true, mode: 0o700 });
  const physical = join(realpathSync(paths.home), 'sessions', basename(expected));
  if (
    relative(physical, realpathSync(expected)) ||
    lstatSync(dirname(expected)).isSymbolicLink() ||
    lstatSync(expected).isSymbolicLink()
  )
    throw new Error('Session directory outside managed storage');
  if (created) syncDirectory(dirname(expected));
  return expected;
}

/** Never follows a user-controlled session symlink or an aliased hardlink. */
export function nativeFile(paths: Paths, record: Pick<SessionRecord, 'id' | 'workspaceId'>, create = true) {
  if (!/^[a-f0-9-]{36}$/i.test(record.id)) throw new Error('Invalid conversation ID');
  const directory = sessionDirectory(paths, record.workspaceId, create);
  const name = record.id + '.jsonl';
  const file = join(directory, name);
  try {
    const info = lstatSync(file);
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      info.nlink !== 1 ||
      relative(join(realpathSync(directory), name), realpathSync(file))
    )
      throw new Error('Session file outside managed storage');
  } catch (error) {
    if (!missing(error)) throw error;
  }
  return file;
}
