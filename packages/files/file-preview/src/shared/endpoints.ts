import { defineRemoteService, endpoint, type Remote } from '@mini-harness/transport/shared';
import { Type } from 'typebox';
import { WorkspaceFileInput } from '@mini-harness/workspaces';
export const PreviewContentSchema = Type.Union([
  Type.Object({ kind: Type.Literal('text'), text: Type.String(), truncated: Type.Boolean() }),
  Type.Object({ kind: Type.Literal('bytes'), data: Type.String(), mimeType: Type.String() }),
  Type.Object({ kind: Type.Literal('binary') }),
  Type.Object({ kind: Type.Literal('directory') }),
]);
export const previewRemote = defineRemoteService('remote.file-preview', {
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

declare module '@mini-harness/cordis' {
  interface Context {
    'remote.file-preview': Remote.Client<typeof previewRemote>;
  }
}
