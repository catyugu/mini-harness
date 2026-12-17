import type { FileView } from '@mini-harness/file-access';
import { defineRemoteService, endpoint, type Remote } from '@mini-harness/transport/shared';
import { Type } from 'typebox';
import { WorkspaceFileInput } from '@mini-harness/workspaces';
export const filesRemote = defineRemoteService('remote.files', {
  tree: endpoint({
    method: 'GET',
    path: '/api/workspaces/:id/files/tree',
    input: Type.Object(WorkspaceFileInput),
    output: Type.Array(Type.Object({ name: Type.String(), directory: Type.Boolean() })),
  }),
  search: endpoint({
    method: 'GET',
    path: '/api/workspaces/:id/files/search',
    input: Type.Object({ ...WorkspaceFileInput, q: Type.Optional(Type.String({ maxLength: 200 })) }),
    output: Type.Array(Type.String()),
  }),
});

export interface DirectoryScope {
  workspaceId: string;
  sessionId?: string;
}
export interface FileTreePort {
  open(path: string, scope: DirectoryScope): void;
}

interface WorkspaceFiles {
  root: string;
  files: FileView;
}

export interface FilesPort {
  tree(workspace: WorkspaceFiles, path: string): ReturnType<FileView['entries']>;
  search(workspace: WorkspaceFiles, query: string, signal: AbortSignal): Promise<string[]>;
}

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.files': Remote.Client<typeof filesRemote>;
    miniFileTree: FileTreePort;
    harnessFiles: FilesPort;
  }
}
