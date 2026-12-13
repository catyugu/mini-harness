import { DomainError } from '@mini-harness/platform/errors';
import { contributeFrontend } from '@mini-harness/platform/modules';
import type { Context } from '@catyugu/mini-harness/cordis';
import { providerId } from './provider-settings.ts';
import { modelRemote } from '../shared/endpoints.ts';
import type { ModelDirectory } from '../index.ts';

export const inject = ['harnessModels', 'harnessRoutes', 'harnessChanges', 'harnessLoader'];

export function apply(ctx: Context) {
  contributeFrontend(ctx, 'web', '@catyugu/mini-harness/client-models/frontend/web');
  const changes = ctx.harnessChanges;
  const invalidate = () => changes.invalidate('models');
  changes.register('models');
  ctx.on('models/catalog-changed', invalidate);
  ctx.on('models/auth-changed', invalidate);
  ctx.on('models/recent-changed', invalidate);
  ctx.on('profile/committed', invalidate);

  const catalog = ctx.harnessModels;
  const providerAdministration = () => ctx.get('harnessProviderAdministration');
  const admin = () => {
    const store = providerAdministration();
    if (!store) throw new DomainError('unavailable', 'Provider administration is disabled');
    return store;
  };
  ctx.harnessRoutes.expose(modelRemote, {
    providers: async () => {
      const store = providerAdministration();
      if (!store) return [];
      await store.available();
      await ctx.harnessLoader.idle();
      return store.providers();
    },
    defaults: ({ id }) => admin().defaultModels(providerId(id)),
    discover: (input, { signal }) => admin().discoverModels(input, signal),
    save: async (input, { signal }) => ({ id: await admin().saveProvider(input, signal) }),
    remove: async (input, { signal }) => ({ id: await admin().removeProvider(input, signal) }),
    directory: async (): Promise<ModelDirectory> => {
      const models = await catalog.available();
      await ctx.harnessLoader.idle();
      const preference = ctx.get('harnessModelPreference')?.recent();
      const recent =
        preference &&
        models.some(({ provider, id }) => provider === preference.provider && id === preference.id);
      const providerAdmin = providerAdministration();
      return {
        models,
        providers: providerAdmin?.providers() ?? [],
        recent: recent ? preference : null,
        canManageProviders: Boolean(providerAdmin),
        protocols: providerAdmin?.protocols() ?? [],
      };
    },
  });
}
