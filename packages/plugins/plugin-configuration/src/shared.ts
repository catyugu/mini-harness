import { Type, type Static } from 'typebox';
import { defineRemoteService, endpoint, type Remote } from '@mini-harness/transport/shared';

const fields = Type.Record(Type.String(), Type.Unknown());
export const ConfigSnapshotSchema = Type.Object(
  {
    config: fields,
    inherited: Type.Union([fields, Type.Null()]),
    override: Type.Union([fields, Type.Null()]),
    version: Type.String(),
    editable: Type.Boolean(),
    reason: Type.Optional(
      Type.Object(
        { code: Type.String(), detail: Type.Optional(Type.String()) },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type ConfigSnapshot = Static<typeof ConfigSnapshotSchema>;
export const ConfigTargetSchema = Type.Union([Type.Literal('profile'), Type.Literal('home')]);
export type ConfigTarget = Static<typeof ConfigTargetSchema>;

const owner = { id: Type.String(), target: ConfigTargetSchema };
export const configurationRemote = defineRemoteService('remote.configuration', {
  read: endpoint({
    method: 'GET',
    path: '/api/settings/plugins/:id',
    input: Type.Object(owner),
    output: ConfigSnapshotSchema,
  }),
  write: endpoint({
    method: 'PUT',
    path: '/api/settings/plugins/:id',
    input: Type.Object({
      ...owner,
      version: Type.String(),
      config: Type.Record(Type.String(), Type.Unknown()),
    }),
    output: ConfigSnapshotSchema,
  }),
  restore: endpoint({
    method: 'DELETE',
    path: '/api/settings/plugins/:id',
    input: Type.Object({ ...owner, version: Type.String() }),
    output: ConfigSnapshotSchema,
  }),
});

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.configuration': Remote.Client<typeof configurationRemote>;
  }
}
