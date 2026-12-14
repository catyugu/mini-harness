import { contributeFrontend } from '@mini-harness/platform/modules';
import { previewRemote } from '../index.ts';
import type { WorkspacePort } from '@mini-harness/workspaces';
import type { PromptSection } from '@mini-harness/prompt';
import type { Context, Plugin } from '@mini-harness/cordis';
import { workspaceOriginal, workspacePreview } from './preview.ts';

function setup(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/client-file-preview/frontend/browser');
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
  const workspaces: WorkspacePort = ctx.harnessWorkspaces;
  routes.expose(previewRemote, {
    async preview({ id, sessionId, path = '.' }, { signal }) {
      const { files } = await workspaces.files(id, sessionId ?? null, signal);
      return workspacePreview(files, path, signal);
    },
    async download({ id, sessionId, path = '.' }, { signal }) {
      const { files } = await workspaces.files(id, sessionId ?? null, signal);
      return workspaceOriginal(files, path, signal);
    },
  });
}

const plugin: Plugin.Object = {
  inject: ['harnessRoutes', 'harnessWorkspaces', 'harnessProfileScopes', 'harnessFileAccess'],
  apply: setup,
};

export default plugin;
