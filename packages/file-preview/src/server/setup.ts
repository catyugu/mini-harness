import type {} from '@mini-harness/agent/prompt-api';
import { workspaceFiles } from '@mini-harness/workspaces/file-request';
import type { Context } from 'mini-harness/cordis';
import { downloadWorkspaceFile, workspacePreview } from './preview.ts';

export function setup(ctx: Context) {
  const { harnessRoutes: routes } = ctx;
  ctx.inject(['harnessPrompt'], (prompt) => {
    prompt.effect(() =>
      prompt.harnessPrompt.register({
        id: 'workspace-file-links',
        render: () =>
          'When referring to existing or generated workspace files in your responses, use Markdown links with workspace-relative paths as destinations and concise filenames or descriptive labels. ' +
          'Enclose destinations containing spaces in angle brackets. Percent-encode URL special characters in filenames, such as # as %23 and % as %25. ' +
          'Do not replace paths inside code blocks or commands with links.',
      }),
    );
  });
  ctx.effect(() =>
    routes.register('GET', '/api/workspaces/:id/files/preview', async (req) => {
      const { files, path } = await workspaceFiles(ctx, req);
      return workspacePreview(files, path, req.signal);
    }),
  );
  ctx.effect(() =>
    routes.register('GET', '/api/workspaces/:id/files/download', async (req) => {
      const { files, path } = await workspaceFiles(ctx, req);
      return downloadWorkspaceFile(files, path, req.signal);
    }),
  );
}
