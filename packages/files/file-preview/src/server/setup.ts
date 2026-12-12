import { previewEndpoints as endpoints } from '../shared/endpoints.ts';
import type {} from '@mini-harness/workspaces/api';
import type { PromptSection } from '@mini-harness/prompt/api';
import type { Context } from '@catyugu/mini-harness/cordis';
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
    prompt.harnessPrompt.register(workspaceLinks);
  });
  routes.register(endpoints.preview, async ({ id, sessionId, path = '.' }, { signal }) => {
    const { files } = await ctx.harnessWorkspaces.files(id, sessionId ?? null, signal);
    return workspacePreview(files, path, signal);
  });
  routes.register(endpoints.download, async ({ id, sessionId, path = '.' }, { signal }) => {
    const { files } = await ctx.harnessWorkspaces.files(id, sessionId ?? null, signal);
    return workspaceOriginal(files, path, signal);
  });
}
