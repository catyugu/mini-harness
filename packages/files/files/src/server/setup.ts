import { explicitFileReader, fileView, type FileView } from '@mini-harness/file-access';
import { DomainError } from '@mini-harness/platform/errors';
import type { Sessions } from '@mini-harness/sessions';
import { resolve } from 'node:path';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import { fileTools } from './tools.ts';
import { FileSearch } from './search.ts';

function setup(ctx: Context) {
  const sessions: Sessions = ctx.harnessSessions;

  for (const [name, bind] of Object.entries(fileTools)) {
    ctx.harnessTools.register({
      name,
      resolve(id, caller) {
        const cwd = sessions.workingDirectory(id);
        return bind({
          cwd,
          access() {
            const files = caller.get('harnessFileAccess');
            if (!files) throw new DomainError('unavailable', 'File access is unavailable');
            return { view: fileView(files, cwd), explicit: explicitFileReader(files, cwd) };
          },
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
    search: ({ files, root }, query, signal) => new FileSearch(root, files).searchFiles(query, signal),
  });
}

interface WorkspaceFiles {
  root: string;
  files: FileView;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    harnessFiles: {
      tree(workspace: WorkspaceFiles, path: string): ReturnType<FileView['entries']>;
      search(
        workspace: WorkspaceFiles,
        query: string,
        signal: AbortSignal,
      ): ReturnType<FileSearch['searchFiles']>;
    };
  }
}

const plugin: Plugin.Object = {
  inject: ['harnessFileAccess', 'harnessState', 'harnessSessions', 'harnessTools'],
  provide: ['harnessFiles'],
  apply: setup,
};

export default plugin;
