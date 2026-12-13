import { defineRemoteService, endpoint, Type } from '@mini-harness/transport/endpoint';
import { WorkspaceFileInput } from '@mini-harness/files';
export const PreviewContentSchema = Type.Union([
  Type.Object({ kind: Type.Literal('text'), text: Type.String(), truncated: Type.Boolean() }),
  Type.Object({ kind: Type.Literal('bytes'), data: Type.String(), mimeType: Type.String() }),
  Type.Object({ kind: Type.Literal('binary') }),
  Type.Object({ kind: Type.Literal('directory') }),
]);
export const previewRemote = defineRemoteService('@catyugu/mini-harness/file-preview:1', {
  preview: endpoint({
    method: 'GET',
    path: '/api/workspaces/:id/files/preview',
    input: Type.Object(WorkspaceFileInput),
    output: PreviewContentSchema,
  }),
  download: endpoint({
    method: 'GET',
    path: '/api/workspaces/:id/files/download',
    input: Type.Object(WorkspaceFileInput),
    output: Type.Object({ data: Type.String() }),
  }),
});
