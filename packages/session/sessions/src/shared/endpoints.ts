import { endpoint, Type } from '@mini-harness/transport/endpoint';
import { SessionRecordSchema } from './identity.ts';
const id = { id: Type.String() };
const empty = Type.Object({}, { additionalProperties: false });
const diagnostics = Type.Array(Type.Object({ id: Type.String(), message: Type.String() }));
const creation = {
  workspaceId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  options: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
};
export const sessionEndpoints = {
  status: endpoint({
    method: 'GET',
    path: '/api/status',
    input: empty,
    output: Type.Object({ pid: Type.Number(), sessionDiagnostics: diagnostics }),
  }),
  list: endpoint({
    method: 'GET',
    path: '/api/sessions',
    input: empty,
    output: Type.Array(SessionRecordSchema),
  }),
  read: endpoint({
    method: 'GET',
    path: '/api/sessions/:id',
    input: Type.Object(id),
    output: SessionRecordSchema,
  }),
  diagnostics: endpoint({
    method: 'GET',
    path: '/api/sessions/diagnostics',
    input: empty,
    output: diagnostics,
  }),
  create: endpoint({
    method: 'POST',
    path: '/api/sessions',
    input: Type.Object(creation, { additionalProperties: false }),
    output: SessionRecordSchema,
    status: 201,
  }),
  attachment: endpoint({
    method: 'GET',
    path: '/api/sessions/:id/attachments/:attachment',
    input: Type.Object({ ...id, attachment: Type.String() }),
    output: Type.Object({ data: Type.String() }),
  }),
  rename: endpoint({
    method: 'PATCH',
    path: '/api/sessions/:id',
    input: Type.Object({ ...id, title: Type.String({ minLength: 1, maxLength: 140, pattern: '\\S' }) }),
    output: SessionRecordSchema,
  }),
  delete: endpoint({
    method: 'POST',
    path: '/api/sessions/delete',
    input: Type.Object({ ids: Type.Array(Type.String(), { maxItems: 200 }) }),
    output: Type.Object({ deleted: Type.Array(Type.String()) }),
  }),
  workspaceList: endpoint({
    method: 'GET',
    path: '/api/workspaces/:id/sessions',
    input: Type.Object(id),
    output: Type.Array(SessionRecordSchema),
  }),
  workspaceCreate: endpoint({
    method: 'POST',
    path: '/api/workspaces/:id/sessions',
    input: Type.Object({ ...id, options: creation.options }, { additionalProperties: false }),
    output: SessionRecordSchema,
    status: 201,
  }),
};
export const ExportSelectionSchema = Type.Object({ ids: Type.Array(Type.String(), { maxItems: 200 }) });
