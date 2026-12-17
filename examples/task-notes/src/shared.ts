import { endpoint } from '@catyugu/mini-harness/transport/shared';
import { Type } from 'typebox';
export const ConfigSchema = Type.Object(
  {
    author: Type.String({ default: 'Local', 'x-public': true }),
    label: Type.String({
      minLength: 1,
      pattern: '\\S',
      default: 'Task progress',
      'x-public': true,
      'x-editable': true,
    }),
  },
  { additionalProperties: false },
);
export const endpoints = {
  cancel: endpoint({
    method: 'POST',
    path: '/api/extensions/task-notes/cancel-follow-up',
    input: Type.Object({ runId: Type.String() }),
    output: Type.Object({ cancelled: Type.Boolean() }),
  }),
  smoke: endpoint({
    method: 'GET',
    path: '/api/extensions/task-notes/smoke',
    input: Type.Object({}),
    output: Type.Object({ label: Type.String(), ready: Type.Boolean(), credential: Type.Boolean() }),
  }),
  credential: endpoint({
    method: 'PUT',
    path: '/api/extensions/task-notes/credential',
    input: Type.Object({ token: Type.String({ minLength: 1, pattern: '\\S' }) }),
    output: Type.Object({ credential: Type.Boolean() }),
  }),
  followUp: endpoint({
    method: 'POST',
    path: '/api/extensions/task-notes/follow-up',
    input: Type.Object({ parentId: Type.String(), message: Type.String({ minLength: 1, pattern: '\\S' }) }),
    output: Type.Object({
      childId: Type.String(),
      runId: Type.String(),
      state: Type.String(),
      text: Type.Optional(Type.String()),
    }),
  }),
};
