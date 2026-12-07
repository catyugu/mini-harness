import { workspaceFiles } from '@mini-harness/workspaces/file-scope';
import type { PromptSection } from '@mini-harness/agent/prompt-api';
import type { Context } from 'mini-harness/cordis';
import { workspaceOriginal, workspacePreview } from './preview.ts';

export function setup(ctx: Context) {
  const { harnessRoutes: routes } = ctx;
  ctx.inject(['harnessPrompt'], (prompt) => {
    const workspaceLinks: PromptSection = {
      id: 'workspace-file-links',
      render: () =>
        'When referring to existing or generated workspace files in your responses, use Markdown links with workspace-relative paths as destinations and concise filenames or descriptive labels. ' +
        'Enclose destinations containing spaces in angle brackets. Percent-encode URL special characters in filenames, such as # as %23 and % as %25. ' +
        'Do not replace paths inside code blocks or commands with links.',
    };
    prompt.effect(() => prompt.harnessPrompt.register(workspaceLinks));
  });
  ctx.effect(() =>
    routes.register('GET', '/api/workspaces/:id/files/preview', async ({ params, url, signal }) => {
      const { files } = await workspaceFiles(ctx, params.id, url.searchParams.get('sessionId'), signal);
      const path = url.searchParams.get('path') ?? '.';
      return workspacePreview(files, path, signal);
    }),
  );
  ctx.effect(() =>
    routes.register('GET', '/api/workspaces/:id/files/download', async ({ params, url, signal }) => {
      const { files } = await workspaceFiles(ctx, params.id, url.searchParams.get('sessionId'), signal);
      const path = url.searchParams.get('path') ?? '.';
      return workspaceOriginal(files, path, signal);
    }),
  );
}
