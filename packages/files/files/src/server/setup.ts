import { explicitFileReader, rootedFileAccess, type RootedFileAccess } from '@mini-harness/file-access/api';
import { DomainError } from '@mini-harness/platform/errors';
import type { Sessions } from '@mini-harness/sessions/records';
import { resolve } from 'node:path';
import type { Context } from 'mini-harness/cordis';
import { fileTools } from './tools.ts';
import { WorkspaceSearch } from './search.ts';
import { containsPath } from '@mini-harness/platform/paths';
import { realpathSync } from 'node:fs';

export function setup(ctx: Context) {
  const sessions: Sessions = ctx.harnessSessions;
  const state = realpathSync.native(ctx.harnessState.paths.home);

  const workspace = (id: string) => {
    const root = sessions.workspacePath(id);
    const workspaceId = sessions.get(id)?.workspaceId;
    if (!root || !workspaceId) throw new DomainError('not_found', 'Conversation workspace not found');
    return { root, workspaceId };
  };
  const access = (caller: Context) => {
    const files = caller.get('harnessFileAccess');
    if (!files) throw new DomainError('unavailable', 'File access is unavailable');
    return files;
  };
  const { read, ...workspaceTools } = fileTools;
  ctx.harnessTools.register({
    name: 'read',
    resolve(id, caller) {
      return read({
        explicit: () => explicitFileReader(access(caller), workspace(id).root),
        attachment: (attachmentId) => {
          const bytes = sessions.readAttachment(id, attachmentId);
          if (!bytes) throw new DomainError('not_found', 'Missing uploaded attachment: ' + attachmentId);
          return bytes;
        },
      });
    },
  });
  for (const [name, bind] of Object.entries(workspaceTools)) {
    ctx.harnessTools.register({
      name,
      visible: (id) => Boolean(ctx.get('harnessWorkspaces') && sessions.get(id)?.workspaceId),
      resolve(id, caller) {
        const { root, workspaceId } = workspace(id);
        return bind({
          cwd: root,
          access: () =>
            rootedFileAccess(access(caller), root, { exclude: (path) => containsPath(state, path) }),
          explicit: () => explicitFileReader(access(caller), root),
          changed: () => ctx.emit('workspace/files-changed', workspaceId),
        });
      },
    });
  }

  ctx.provide('harnessFiles', {
    async tree({ files, root }, path) {
      return (await files.entries(resolve(root, path))).filter(({ name }) => name !== '.git');
    },
    search: ({ files, root }, query, signal) => new WorkspaceSearch(root, files).searchFiles(query, signal),
  });
}

interface WorkspaceFiles {
  root: string;
  files: RootedFileAccess;
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessFiles: {
      tree(workspace: WorkspaceFiles, path: string): ReturnType<RootedFileAccess['entries']>;
      search(
        workspace: WorkspaceFiles,
        query: string,
        signal: AbortSignal,
      ): ReturnType<WorkspaceSearch['searchFiles']>;
    };
  }
}
