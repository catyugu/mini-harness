import { observe } from '@mini-harness/plugin-api/observations';
import type { Context } from 'mini-harness/cordis';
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
}
