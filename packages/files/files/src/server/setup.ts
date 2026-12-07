import { explicitFileReader, rootedFileAccess, type RootedFileAccess } from '@mini-harness/file-access/api';
import { DomainError } from '@mini-harness/platform/errors';
import type { Sessions } from '@mini-harness/sessions/records';
import { resolve } from 'node:path';
import type { Context } from 'mini-harness/cordis';
import { fileTools, fileToolNames } from './tools.ts';
import { WorkspaceSearch } from './search.ts';
import { containsPath } from '@mini-harness/platform/paths';
import { realpathSync } from 'node:fs';

export function setup(ctx: Context) {
  const sessions: Sessions = ctx.harnessSessions;
  const state = realpathSync.native(ctx.harnessState.paths.home);

  for (const [index, name] of fileToolNames.entries()) {
    const writes = name === 'edit' || name === 'write';
    ctx.effect(() =>
      ctx.harnessTools.register({
        name,
        visible: (id) => Boolean(ctx.get('harnessWorkspaces') && sessions.get(id)?.workspaceId),
        resolve(id, caller = ctx) {
          const root = sessions.workspacePath(id);
          const workspaceId = sessions.get(id)?.workspaceId;
          if (!root || !workspaceId) throw new DomainError('not_found', 'Conversation workspace not found');
          const access = () => {
            const files = caller.get('harnessFileAccess');
            if (!files) throw new DomainError('unavailable', 'File access is unavailable');
            return files;
          };
          const tool = fileTools(
            root,
            () => rootedFileAccess(access(), root, { exclude: (path) => containsPath(state, path) }),
            () => explicitFileReader(access(), root),
          )[index];
          return {
            ...tool,
            tags: writes ? undefined : ['readOnly'],
            async execute(...args: Parameters<typeof tool.execute>) {
              const result = await tool.execute(...args);
              if (writes && result.state === 'finished') ctx.emit('workspace/files-changed', workspaceId);
              return result;
            },
          };
        },
      }),
    );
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
