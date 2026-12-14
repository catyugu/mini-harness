import { contributeFrontend } from '@mini-harness/platform/modules';
import type { Context } from '@mini-harness/cordis';
import { providerRemote } from '../shared/endpoints.ts';
import { providerId } from './provider-settings.ts';
import type { ProviderDirectory } from '../index.ts';

export const inject = ['harnessProviderAdministration', 'harnessRoutes', 'harnessChanges', 'harnessLoader'];

export function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/provider-pi/frontend/browser');
  const changes = ctx.harnessChanges;
  const invalidate = () => changes.invalidate('provider-pi');
  changes.register('provider-pi');
  ctx.on('models/catalog-changed', invalidate);
  ctx.on('models/auth-changed', invalidate);
  ctx.on('profile/committed', invalidate);

  const admin = ctx.harnessProviderAdministration;
  ctx.harnessRoutes.expose(providerRemote, {
    directory: async (): Promise<ProviderDirectory> => {
      await admin.available();
      await ctx.harnessLoader.idle();
      return { providers: admin.providers(), protocols: admin.protocols() };
    },
    defaults: ({ id }) => admin.defaultModels(providerId(id)),
    discover: (input, { signal }) => admin.discoverModels(input, signal),
    save: async (input, { signal }) => ({ id: await admin.saveProvider(input, signal) }),
    remove: async (input, { signal }) => ({ id: await admin.removeProvider(input, signal) }),
  });
}
