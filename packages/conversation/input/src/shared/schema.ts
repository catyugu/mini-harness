import { Type } from 'typebox';
export const AttachmentSchema = Type.Object({
  name: Type.String(),
  mimeType: Type.String(),
  data: Type.String(),
});
export const StoredAttachmentSchema = Type.Object({
  name: Type.String(),
  mimeType: Type.String(),
  id: Type.String(),
  size: Type.Number(),
});
export const MessageOriginSchema = Type.Object({
  source: Type.Enum(['user', 'agent', 'plugin', 'task']),
  label: Type.Optional(Type.String()),
  senderSessionId: Type.Optional(Type.String()),
  taskId: Type.Optional(Type.String()),
  contribution: Type.Optional(Type.Object({ plugin: Type.String(), key: Type.String() })),
});
