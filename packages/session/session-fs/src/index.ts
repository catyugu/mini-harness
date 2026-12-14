import type { Plugin } from '@mini-harness/cordis';
import type { RequestPreparation } from '@mini-harness/conversation';
import { attachmentDirectory } from './attachments.ts';
import { SessionFS } from './persistence.ts';

const plugin: Plugin.Object = {
  inject: ['harnessState'],
  provide: ['harnessSessionPersistence'],
  apply(ctx) {
    const paths = ctx.harnessState.paths;
    ctx.provide('harnessSessionPersistence', new SessionFS(paths));
    ctx.on(
      'runs/prepare-request',
      (request, { sessionId }: RequestPreparation) => {
        const directory = attachmentDirectory(paths.home, sessionId);
        if (!directory) return;
        return {
          ...request,
          systemPrompt: [request.systemPrompt, attachmentLocation(directory)].filter(Boolean).join('\n\n'),
        };
      },
      { prepend: true },
    );
  },
};

export default plugin;

function attachmentLocation(directory: string) {
  return (
    'Original uploads are stored in ' +
    JSON.stringify(directory) +
    '. Each indexed hash is the filename. Use ordinary filesystem paths. Do not modify original uploads.'
  );
}
