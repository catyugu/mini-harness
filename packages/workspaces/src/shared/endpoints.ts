import { defineRemoteService, endpoint, type Remote } from '@mini-harness/transport/shared';
import { Type } from 'typebox';
import type { Static } from 'typebox';
export const WorkspaceRecordSchema = Type.Object({
  id: Type.String(),
  path: Type.String(),
  name: Type.String(),
});
export type WorkspaceRecord = Static<typeof WorkspaceRecordSchema>;

export const workspaceRemote = defineRemoteService('remote.workspaces', {
  list: endpoint({
    method: 'GET',
    path: '/api/workspaces',
    input: Type.Object({}),
    output: Type.Array(WorkspaceRecordSchema),
  }),
  directories: endpoint({
    method: 'GET',
    path: '/api/workspaces/directories',
    input: Type.Object({ path: Type.Optional(Type.String()) }),
    output: Type.Object({
      path: Type.String(),
      parent: Type.Union([Type.String(), Type.Null()]),
      directories: Type.Array(Type.Object({ name: Type.String(), path: Type.String() })),
    }),
  }),
  reorder: endpoint({
    method: 'PUT',
    path: '/api/workspaces',
    input: Type.Object({ ids: Type.Array(Type.String()) }),
    output: Type.Array(WorkspaceRecordSchema),
  }),
  create: endpoint({
    method: 'POST',
    path: '/api/workspaces',
    input: Type.Object({ path: Type.String(), name: Type.Optional(Type.String()) }),
    output: WorkspaceRecordSchema,
    status: 201,
  }),
  rename: endpoint({
    method: 'PATCH',
    path: '/api/workspaces/:id',
    input: Type.Object({ id: Type.String(), name: Type.String() }),
    output: WorkspaceRecordSchema,
  }),
  remove: endpoint({
    method: 'DELETE',
    path: '/api/workspaces/:id',
    input: Type.Object({ id: Type.String() }),
    output: Type.Object({ removed: Type.String(), deleted: Type.Array(Type.String()) }),
  }),
});

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.workspaces': Remote.Client<typeof workspaceRemote>;
  }
}

export const WorkspaceFileInput = {
  id: Type.String(),
  sessionId: Type.Optional(Type.String()),
  path: Type.Optional(Type.String()),
};
