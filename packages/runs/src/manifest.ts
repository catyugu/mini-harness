import type { Context, Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { observe } from '@mini-harness/plugin-api/observations';
import { Runs } from './runs.ts';

export const metadata: PluginInfo = {
  title: 'Runs',
  description: 'Run lifecycle',
};

function setup(ctx: Context) {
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

const plugin: Plugin.Object = {
  inject: ['harnessProfileScopes', 'harnessSessions', 'harnessTasks'],
  provide: ['harnessRuns'],
  apply: setup,
};

export default plugin;
