import { defineRemoteService, endpoint, Type, type Remote } from '@mini-harness/transport/endpoint';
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

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.files': Remote.Client<typeof filesRemote>;
    miniFileTree: FileTreePort;
  }
}
