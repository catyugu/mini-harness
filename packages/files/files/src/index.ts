import { defineRemoteService, endpoint, Type, type Remote } from '@mini-harness/transport/endpoint';
export const WorkspaceFileInput = {
  id: Type.String(),
  sessionId: Type.Optional(Type.String()),
  path: Type.Optional(Type.String()),
};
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
declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    'remote.files': Remote.Client<typeof filesRemote>;
    miniFileTree: { open(path: string, scope: DirectoryScope): void };
  }
}
