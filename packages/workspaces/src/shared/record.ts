import { Type, type Static } from 'typebox';
export const WorkspaceRecordSchema = Type.Object({
  id: Type.String(),
  path: Type.String(),
  name: Type.String(),
});
export type WorkspaceRecord = Static<typeof WorkspaceRecordSchema>;
