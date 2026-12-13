import { previewEndpoints as endpoints } from '../index.ts';
import type {} from '@mini-harness/workspaces';
import type { PromptSection } from '@mini-harness/prompt';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import { workspaceOriginal, workspacePreview } from './preview.ts';

function setup(ctx: Context) {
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

const plugin: Plugin.Object = {
  inject: ['harnessRoutes', 'harnessWorkspaces', 'harnessProfileScopes', 'harnessFileAccess'],
  apply: setup,
};

export default plugin;

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/client-file-preview/browser-manifest',
    entry: '@catyugu/mini-harness/client-file-preview/frontend/web',
  },
};
