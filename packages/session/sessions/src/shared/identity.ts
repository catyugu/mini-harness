import { Type, type Static } from 'typebox';

export const SessionOriginSchema = Type.Object({
  sessionId: Type.String(),
  entryId: Type.Union([Type.String(), Type.Null()]),
});
export const SessionRecordSchema = Type.Object({
  id: Type.String(),
  workspaceId: Type.Union([Type.String(), Type.Null()]),
  ownerId: Type.Union([Type.String(), Type.Null()]),
  origin: Type.Union([SessionOriginSchema, Type.Null()]),
  title: Type.String(),
  titleSource: Type.Union([Type.Literal('auto'), Type.Literal('manual')]),
  createdAt: Type.String(),
});
export const SessionSearchResultSchema = Type.Object({
  id: Type.String(),
  field: Type.Union([Type.Literal('title'), Type.Literal('message')]),
  snippet: Type.String(),
  match: Type.Tuple([Type.Number(), Type.Number()]),
});
export type SessionOrigin = Static<typeof SessionOriginSchema>;
export type SessionRecord = Static<typeof SessionRecordSchema>;
export type SessionSearchResult = Static<typeof SessionSearchResultSchema>;
