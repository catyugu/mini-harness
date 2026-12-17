import { contributeFrontend } from '@mini-harness/frontend-contribution';
import type { Context } from '@mini-harness/cordis';
import { providerRemote } from './shared.ts';

const inject = ['harnessProviderAdministration', 'harnessRoutes', 'harnessChanges'];

function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/pi-administration-ui/frontend/browser');
  const changes = ctx.harnessChanges;
  const invalidate = () => changes.invalidate('provider-pi');
  changes.register('provider-pi');
  ctx.on('provider-pi/changed', invalidate);
  ctx.on('profile/committed', invalidate);

  const admin = ctx.harnessProviderAdministration;
  ctx.harnessRoutes.expose(providerRemote, {
    directory: (_, { signal }) => admin.directory(signal),
    defaults: ({ id }) => admin.defaultModels(id),
    discover: (input, { signal }) => admin.discoverModels(input, signal),
    save: async (input, { signal }) => ({ id: await admin.saveProvider(input, signal) }),
    remove: async (input, { signal }) => ({ id: await admin.removeProvider(input, signal) }),
  });
}

export default { inject, apply };
