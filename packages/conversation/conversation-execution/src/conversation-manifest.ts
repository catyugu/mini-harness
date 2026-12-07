import type { Plugin } from 'mini-harness/cordis';
import { ConversationExecution } from './conversation.ts';
import { transcriptNamespace } from './transcript.ts';
import type { SessionChange } from '@mini-harness/sessions/records';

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
    ctx.on('session/display-group', (id, record) => {
      if (record.type === 'plugin-record' && record.namespace !== transcriptNamespace)
        return execution.currentRun(id)?.id;
    });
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
  },
};

export default plugin;
