import { explicitFileReader, rootedFileAccess, type RootedFileAccess } from '@mini-harness/file-access/api';
import { DomainError } from '@mini-harness/platform/errors';
import type { Sessions } from '@mini-harness/sessions/records';
import { attachmentIdPattern } from '@mini-harness/sessions/persistence';
import { resolve } from 'node:path';
import type { Context } from 'mini-harness/cordis';
import { fileTools } from './tools.ts';
import { WorkspaceSearch } from './search.ts';
import { containsPath } from '@mini-harness/platform/paths';
import { realpathSync } from 'node:fs';

export function setup(ctx: Context) {
  const sessions: Sessions = ctx.harnessSessions;
  const state = realpathSync.native(ctx.harnessState.paths.home);

  for (const [name, bind] of Object.entries(fileTools)) {
    ctx.harnessTools.register({
      name,
      resolve(id, caller) {
        const cwd = sessions.workingDirectory(id);
        const access = () => {
          const files = caller.get('harnessFileAccess');
          if (!files) throw new DomainError('unavailable', 'File access is unavailable');
          return files;
        };
        const reader = () => explicitFileReader(access(), cwd);
        return bind({
          cwd,
          access: () => rootedFileAccess(access(), cwd, { exclude: (path) => containsPath(state, path) }),
          explicit: () => ({
            async *chunks(path, signal) {
              if (!path.startsWith('attachment:')) {
                yield* reader().chunks(path, signal);
                return;
              }
              signal?.throwIfAborted();
              const attachmentId = path.slice('attachment:'.length);
              if (!attachmentIdPattern.test(attachmentId))
                throw new DomainError('invalid_input', 'Invalid attachment ID');
              const bytes = sessions.readAttachment(id, attachmentId);
              if (!bytes) throw new DomainError('not_found', 'Missing uploaded attachment: ' + attachmentId);
              yield bytes;
            },
            entries: (path, signal) => reader().entries(path, signal),
          }),
          changed: () => {
            const workspaceId = sessions.get(id)?.workspaceId;
            if (workspaceId) ctx.emit('workspace/files-changed', workspaceId);
          },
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
