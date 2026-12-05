import type { Plugin } from 'mini-harness/cordis';
import { ConversationExecution } from './conversation.ts';
import { inboxNamespace } from './inbox.ts';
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
        busy: (id) => Boolean(execution.current(id)),
        async quiesce(ids) {
          await Promise.all(ids.map((id) => execution.remove(id)));
        },
      }),
    );
    ctx.effect(() => {
      const changed = (event: Event) => {
        if (!(event instanceof CustomEvent)) return;
        const { id, commit } = (event as CustomEvent<SessionChange>).detail;
        if (!commit) return;
        try {
          execution.committed(id, commit);
        } catch (error) {
          ctx.logger.error('Could not project conversation commit ' + commit.entry.id, error);
        }
      };
      catalog.events.addEventListener('change', changed);
      return () => catalog.events.removeEventListener('change', changed);
    });
    ctx.inject(['harnessChanges'], (transport) => {
      const changes = transport.harnessChanges;
      transport.effect(() => changes.register('queue'));
      transport.effect(() => {
        const changed = (event: Event) => {
          if (!(event instanceof CustomEvent)) return;
          const { id, commit } = (event as CustomEvent<SessionChange>).detail;
          if (commit?.entry.type === 'plugin-record' && commit.entry.namespace === inboxNamespace)
            changes.invalidate('queue', id);
        };
        catalog.events.addEventListener('change', changed);
        return () => catalog.events.removeEventListener('change', changed);
      });
    });
    ctx.inject(['harnessRoutes'], registerRoutes);
  },
};

export default plugin;
