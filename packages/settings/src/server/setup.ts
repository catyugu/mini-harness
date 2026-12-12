import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import { assertData } from '@mini-harness/plugin-api/configuration';
import { readConfig, writeConfig, restoreConfig } from '@mini-harness/transport/configuration';
import { patchSettings } from '../index.ts';
import { readConfiguration, saveConfiguration } from './configuration.ts';

function setup(ctx: Context) {
  const routes = ctx.harnessRoutes;
  routes.register(readConfig, ({ id, target }) => readConfiguration(ctx, id, target));
  routes.register(writeConfig, ({ id, target, version, config }, { signal }) =>
    saveConfiguration(ctx, id, version, config, target, signal),
  );
  routes.register(restoreConfig, ({ id, target, version }, { signal }) =>
    saveConfiguration(ctx, id, version, null, target, signal),
  );
  routes.register(patchSettings, async ({ patches }, { signal }) => {
    assertData(patches);
    await ctx.harnessProfile.update(patches, signal);
    return ctx.harnessGateway.bootstrap();
  });
}

const plugin: Plugin.Object = {
  inject: ['harnessProfile', 'harnessRoutes', 'harnessGateway'],
  apply: setup,
};

export default plugin;
