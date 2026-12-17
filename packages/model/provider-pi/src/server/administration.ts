import { contributeFrontend } from '@mini-harness/frontend-contribution';
import type { Context } from '@mini-harness/cordis';
import { providerRemote } from '../shared/endpoints.ts';
import { providerId } from './provider-settings.ts';

export const inject = ['harnessProviderAdministration', 'harnessRoutes', 'harnessChanges'];

export function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/provider-pi/frontend/browser');
  const changes = ctx.harnessChanges;
  const invalidate = () => changes.invalidate('provider-pi');
  changes.register('provider-pi');
  ctx.on('provider-pi/changed', invalidate);
  ctx.on('profile/committed', invalidate);

  const admin = ctx.harnessProviderAdministration;
  ctx.harnessRoutes.expose(providerRemote, {
    directory: (_, { signal }) => admin.directory(signal),
    defaults: ({ id }) => admin.defaultModels(providerId(id)),
    discover: (input, { signal }) => admin.discoverModels(input, signal),
    save: async (input, { signal }) => ({ id: await admin.saveProvider(input, signal) }),
    remove: async (input, { signal }) => ({ id: await admin.removeProvider(input, signal) }),
  });
}
