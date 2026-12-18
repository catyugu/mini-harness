import { contributeFrontend } from '@mini-harness/frontend-contribution';
import type { PromptPort } from '@mini-harness/prompt';
import type { Plugin } from '@mini-harness/cordis';
import { mountPreviews } from './server/preview.ts';

export default {
  inject: ['harnessRoutes', 'harnessWorkspaces'],
  apply(ctx) {
    contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/client-file-preview/frontend/browser');
    ctx.inject(['harnessPrompt'], ({ harnessPrompt }: { harnessPrompt: Pick<PromptPort, 'register'> }) => {
      harnessPrompt.register({
        id: 'workspace-file-links',
        render: () =>
          'When referring to existing or generated workspace files in your responses, use Markdown links with workspace-relative paths as destinations and concise filenames or descriptive labels. ' +
          'Enclose destinations containing spaces in angle brackets. Percent-encode URL special characters in filenames, such as # as %23 and % as %25. ' +
          'Do not replace paths inside code blocks or commands with links.',
      });
    });
    mountPreviews(ctx.harnessRoutes, ctx.harnessWorkspaces);
  },
} satisfies Plugin.Object;
