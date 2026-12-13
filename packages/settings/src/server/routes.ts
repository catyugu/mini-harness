import { contributeFrontend } from '@mini-harness/platform/modules';
import type { Context, Plugin } from '@catyugu/mini-harness/cordis';
import { assertData } from '@mini-harness/cordis-include/profile';
import { configurationRemote } from '@mini-harness/transport/configuration';
import { patchSettings } from '../index.ts';
import { readConfiguration, saveConfiguration } from './configuration.ts';

function setup(ctx: Context) {
  contributeFrontend(ctx, 'web', '@catyugu/mini-harness/client-settings/frontend/web');
  const routes = ctx.harnessRoutes;
  routes.expose(configurationRemote, {
    read: ({ id, target }) => readConfiguration(ctx, id, target),
    write: ({ id, target, version, config }, { signal }) =>
      saveConfiguration(ctx, id, version, config, target, signal),
    restore: ({ id, target, version }, { signal }) =>
      saveConfiguration(ctx, id, version, null, target, signal),
  });
  routes.register(patchSettings, async ({ patches }, { signal }) => {
    assertData(patches);
    await ctx.harnessProfile.update(patches, signal);
    return {};
  });
}

const plugin: Plugin.Object = {
  inject: ['harnessProfile', 'harnessRoutes'],
  apply: setup,
};

export default plugin;
