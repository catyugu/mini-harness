import { contributeFrontend } from '@mini-harness/frontend-contribution';
import { previewRemote } from './shared.ts';
import type { WorkspacePort } from '@mini-harness/workspaces';
import { workspaceLinkGuidance } from '@mini-harness/workspace-links/shared';
import type { PromptPort } from '@mini-harness/prompt';
import type { Context, Plugin } from '@mini-harness/cordis';
import { workspaceOriginal, workspacePreview } from './server/preview.ts';

function setup(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/client-file-preview/frontend/browser');
  const { harnessRoutes: routes } = ctx;
  ctx.inject(['harnessPrompt'], (prompt) => {
    const prompts: PromptPort = prompt.harnessPrompt;
    prompts.register(workspaceLinkGuidance);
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
  inject: ['harnessRoutes', 'harnessWorkspaces'],
  apply: setup,
};

export default plugin;
