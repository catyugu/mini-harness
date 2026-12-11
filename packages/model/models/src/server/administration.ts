import { DomainError } from '@mini-harness/platform/errors';
import type { Context } from 'mini-harness/cordis';
import { providerId } from './provider-settings.ts';
import { modelEndpoints as endpoints } from '../shared/endpoints.ts';
import type { ModelDirectory } from '../shared/providers.ts';

export function setupAdministration(ctx: Context) {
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
  ctx.harnessRoutes.register(endpoints.providers, async (_input, { signal }) => {
    const store = providerAdministration();
    if (!store) return [];
    await store.available();
    await ctx.harnessLoader.idle();
    return store.providers(signal);
  });
  ctx.harnessRoutes.register(endpoints.defaults, ({ id }) => admin().defaultModels(providerId(id)));
  ctx.harnessRoutes.register(endpoints.discover, (input, { signal }) =>
    admin().discoverModels(input, signal),
  );
  ctx.harnessRoutes.register(endpoints.save, async (input, { signal }) => ({
    id: await admin().saveProvider(input, signal),
  }));
  ctx.harnessRoutes.register(endpoints.remove, async (input, { signal }) => ({
    id: await admin().removeProvider(input, signal),
  }));
  ctx.harnessRoutes.register(endpoints.directory, async (_input, { signal }): Promise<ModelDirectory> => {
    const models = await catalog.available();
    await ctx.harnessLoader.idle();
    const preference = ctx.get('harnessModelPreference')?.recent();
    const recent =
      preference &&
      models.some(({ provider, id }) => provider === preference.provider && id === preference.id);
    const providerAdmin = providerAdministration();
    return {
      models,
      providers: (await providerAdmin?.providers(signal)) ?? [],
      recent: recent ? preference : null,
      canManageProviders: Boolean(providerAdmin),
      protocols: providerAdmin?.protocols() ?? [],
    };
  });
}
