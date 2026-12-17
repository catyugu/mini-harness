import { defineRemoteService, endpoint, type Remote } from '@mini-harness/transport/shared';
import { Type } from 'typebox';
import { WorkspaceFileInput } from '@mini-harness/workspaces';
export const gitRemote = defineRemoteService('remote.git-diff', {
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
});

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.git-diff': Remote.Client<typeof gitRemote>;
  }
}
