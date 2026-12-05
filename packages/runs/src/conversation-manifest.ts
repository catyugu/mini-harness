import type { Plugin } from 'mini-harness/cordis';
import { ConversationExecution } from './conversation.ts';
import { inboxNamespace } from './inbox.ts';
import { transcriptMessage, transcriptNamespace } from './transcript.ts';
import { registerRoutes } from './routes.ts';

export const metadata = {
  title: 'Conversation execution',
  description: 'Conversation input, revisions and transcript',
};

const plugin: Plugin.Object = {
  inject: ['harnessSessions', 'harnessRuns'],
  provide: ['harnessConversationExecution'],
  apply(ctx) {
    const { harnessSessions: catalog, harnessRuns: runs } = ctx;
    const execution = new ConversationExecution(ctx, catalog, runs);
    ctx.provide('harnessConversationExecution', execution);
    ctx.on('harness/start', () => execution.recover());
    ctx.effect(() => {
      const idle = (event: Event) => execution.wake((event as CustomEvent).detail.id);
      runs.events.addEventListener('idle', idle);
      return () => runs.events.removeEventListener('idle', idle);
    });
    ctx.effect(() => {
      const changed = (event: Event) => {
        if (
          event instanceof CustomEvent &&
          event.detail.record &&
          (event.detail.namespace !== transcriptNamespace || event.detail.record.records.length)
        )
          runs.publishBranch(event.detail.id, event.detail.record);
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
          const { id, namespace, entryId } = event.detail;
          if (
            namespace === inboxNamespace ||
            (namespace === transcriptNamespace && transcriptMessage(catalog.entry(id, entryId))?.inboxId)
          )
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
