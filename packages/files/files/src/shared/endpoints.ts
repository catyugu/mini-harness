import { endpoint, Type } from '@mini-harness/transport/endpoint';
export const WorkspaceFileInput = {
  id: Type.String(),
  sessionId: Type.Optional(Type.String()),
  path: Type.Optional(Type.String()),
};
export const fileEndpoints = {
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
};
