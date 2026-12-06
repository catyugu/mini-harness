import { rootedFileAccess, type RootedFileAccess } from '@mini-harness/file-access/api';
import { realpath } from 'node:fs/promises';
import { containsPath } from '@mini-harness/platform/paths';
import { DomainError } from '@mini-harness/platform/errors';
import type { Context } from 'mini-harness/cordis';

/** Prepare the selected resource scope and exclude private harness state. */
export async function workspaceFiles(
  ctx: Context,
  workspaceId: string,
  session: string | null,
  signal: AbortSignal,
) {
  const workspace = ctx.harnessWorkspaces.get(workspaceId);
  const scopes = ctx.harnessProfileScopes;
  const owner = `workspace:${workspace.id}` as const;
  const key = session ? (`session:${session}` as const) : owner;
  if (session && !scopes.address(key).includes(owner))
    throw new DomainError('not_found', 'Conversation not found');
  await scopes.prepare(key, signal);
  const root = ctx.harnessWorkspaces.resolveRoot(workspace.path, workspace.id);
  const state = await realpath(ctx.harnessState.paths.home);
  const access = scopes.context(key).get('harnessFileAccess');
  if (!access) throw new DomainError('unavailable', 'File access is unavailable in this scope');
  const files: RootedFileAccess = rootedFileAccess(access, root, {
    exclude: (path) => containsPath(state, path),
  });
  return { files, root };
}
