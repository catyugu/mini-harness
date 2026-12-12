import type { Plugin } from '@catyugu/mini-harness/cordis';
import { Conversation } from './conversation.ts';
import { transcriptNamespace } from './transcript.ts';
import { attachmentLocation } from '@mini-harness/input/prepare';

const plugin: Plugin.Object = {
  inject: ['harnessProfileScopes', 'harnessSessions', 'harnessTasks'],
  provide: ['harnessConversation'],
  apply(ctx) {
    const catalog = ctx.harnessSessions;
    const execution = new Conversation(ctx, catalog);
    ctx.provide('harnessConversation', execution);
    ctx.effect(() => () => execution.dispose());
    ctx.on('conversation/waiting-for-user-changed', (id) => execution.metadataChanged(id));
    ctx.on('harness/start', () => execution.recover());
    ctx.on('profile/committed', () => execution.projectionChanged());
    ctx.on(
      'runs/prepare-request',
      (request, { sessionId }) => {
        const directory = catalog.attachmentDirectory(sessionId);
        if (!directory) return;
        return {
          ...request,
          systemPrompt: [request.systemPrompt, attachmentLocation(directory)].filter(Boolean).join('\n\n'),
        };
      },
      { prepend: true },
    );
    ctx.on('conversation/input-restriction-changed', (id) => queueMicrotask(() => execution.wake(id)));
    ctx.on('session/display-group', (id, record) => {
      if (record.type === 'plugin-record' && record.namespace !== transcriptNamespace)
        return execution.currentRun(id)?.id;
    });
    ctx.effect(() =>
      catalog.registerResources({
        busy: (id) => execution.busy(id),
        async drain(ids) {
          await Promise.all(ids.map((id) => execution.remove(id)));
        },
      }),
    );
    ctx.on(
      'session/changed',
      ({ id, commit }) => {
        if (commit) execution.committed(id, commit);
        else execution.metadataChanged(id);
      },
      { prepend: true },
    );
  },
};

export default plugin;
