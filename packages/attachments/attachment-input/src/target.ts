import { Type, type Static } from 'typebox';

export const uuidSchema = Type.String({ pattern: '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' });
const entryId = Type.String({ pattern: '^[a-f0-9]{32}$' });
export const targetSchema = Type.Object(
  {
    workspaceId: Type.Union([Type.String({ maxLength: 128 }), Type.Null()]),
    sessionId: Type.Optional(uuidSchema),
    sourceEntryId: Type.Optional(entryId),
  },
  { additionalProperties: false },
);
export type AttachmentTarget = Static<typeof targetSchema>;
