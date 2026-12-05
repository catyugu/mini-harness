import { transcriptMessage, transcriptNamespace } from './transcript.ts';
import { inboxNamespace } from './inbox.ts';
import { observe } from '@mini-harness/plugin-api/observations';
import type { Context } from 'mini-harness/cordis';
import { registerRoutes } from './routes.ts';
import { Runs } from './runs.ts';

export function setup(ctx: Context) {
  const { harnessSessions: catalog, harnessProfileScopes: scopes } = ctx;
  const runs = new Runs(ctx, catalog, ctx.harnessTasks, scopes, (event, signal) =>
    observe(ctx, event, signal, catalog.runScope(event.sessionId)),
  );
  ctx.provide('harnessRuns', runs);
  ctx.effect(() =>
    catalog.beforeDelete({
      busy: (id) => Boolean(runs.current(id)),
      async quiesce(ids) {
        await Promise.all(ids.map((id) => runs.remove(id)));
      },
    }),
  );
  ctx.on('harness/start', () => runs.recover());
  ctx.effect(() => {
    const changed = (event: Event) => {
      if (
        event instanceof CustomEvent &&
        event.detail.record &&
        (event.detail.namespace !== transcriptNamespace || event.detail.record.records.length)
      )
        runs.branchChanged(event.detail.id, event.detail.record);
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
}
