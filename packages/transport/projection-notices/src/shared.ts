import { Type, type Static } from 'typebox';
import { endpoint } from '@mini-harness/transport/shared';
export const ProjectionNoticeSchema = Type.Union([
  Type.Object({
    type: Type.Literal('snapshot'),
    revisions: Type.Record(Type.String(), Type.Union([Type.Number(), Type.Undefined()])),
  }),
  Type.Object({
    type: Type.Literal('change'),
    domain: Type.String(),
    revision: Type.Number(),
    resourceId: Type.Optional(Type.String()),
  }),
]);
export type ProjectionNotice = Static<typeof ProjectionNoticeSchema>;
export const changesEndpoint = endpoint({
  method: 'GET',
  path: '/api/changes',
  input: Type.Object({}),
  output: ProjectionNoticeSchema,
  stream: true,
});
