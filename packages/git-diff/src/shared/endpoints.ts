import { endpoint, Type } from '@mini-harness/transport/endpoint';
import { WorkspaceFileInput } from '@mini-harness/files/endpoints';
export const gitEndpoints = {
  changes: endpoint({
    method: 'GET',
    path: '/api/workspaces/:id/files/changes',
    input: Type.Object(WorkspaceFileInput),
    output: Type.Object({
      available: Type.Boolean(),
      files: Type.Array(Type.Object({ path: Type.String(), status: Type.String() })),
      reason: Type.Optional(Type.String()),
      truncated: Type.Optional(Type.Boolean()),
    }),
  }),
  diff: endpoint({
    method: 'GET',
    path: '/api/workspaces/:id/files/diff',
    input: Type.Object(WorkspaceFileInput),
    output: Type.Object({
      path: Type.String(),
      content: Type.String(),
      truncated: Type.Optional(Type.Boolean()),
    }),
  }),
};
