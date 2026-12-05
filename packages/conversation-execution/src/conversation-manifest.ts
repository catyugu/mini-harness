import type { Plugin } from 'mini-harness/cordis';
import { ConversationExecution } from './conversation.ts';
import type { SessionChange } from '@mini-harness/sessions/records';
import { registerRoutes } from './routes.ts';

export const metadata = {
  title: 'Conversation execution',
  description: 'Conversation runs, inbox and transcript',
};

const plugin: Plugin.Object = {
  inject: ['harnessProfileScopes', 'harnessSessions', 'harnessTasks'],
  provide: ['harnessConversationExecution'],
  apply(ctx) {
    const catalog = ctx.harnessSessions;
    const execution = new ConversationExecution(ctx, catalog);
    ctx.provide('harnessConversationExecution', execution);
    ctx.on('harness/start', () => execution.recover());
    ctx.harnessTasks.subscribe((event) => execution.taskChanged(event));
    ctx.effect(() =>
      catalog.beforeDelete({
        busy: (id) => execution.busy(id),
        async quiesce(ids) {
          await Promise.all(ids.map((id) => execution.remove(id)));
        },
      }),
    );
    ctx.effect(() => {
      const changed = (event: Event) => {
        if (!(event instanceof CustomEvent)) return;
        const { id, commit } = (event as CustomEvent<SessionChange>).detail;
        if (commit) execution.committed(id, commit);
      };
      catalog.events.addEventListener('change', changed);
      return () => catalog.events.removeEventListener('change', changed);
    });
    ctx.inject(['harnessChanges'], (transport) => {
      const changes = transport.harnessChanges;
      transport.effect(() => changes.register('queue'));
    });
    ctx.inject(['harnessRoutes'], registerRoutes);
  },
};

export default plugin;
