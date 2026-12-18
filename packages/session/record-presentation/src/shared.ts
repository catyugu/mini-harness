import { Type } from 'typebox';

export const DisplayRecordSchema = Type.Object({
  type: Type.Literal('record'),
  id: Type.String(),
  plugin: Type.String(),
  instanceId: Type.String(),
  kind: Type.String(),
  title: Type.String(),
  content: Type.Optional(Type.Unknown()),
});
export const LiveRecordSchema = Type.Object({
  ...DisplayRecordSchema.properties,
  activity: Type.Optional(
    Type.Union([Type.String(), Type.Object({ en: Type.String(), zh: Type.Optional(Type.String()) })]),
  ),
  streams: Type.Optional(Type.Immutable(Type.Record(Type.String(), Type.String()))),
});
