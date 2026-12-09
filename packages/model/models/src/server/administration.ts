import { DomainError } from '@mini-harness/platform/errors';
import type { Context } from 'mini-harness/cordis';
import { providerId } from './provider-settings.ts';
import { assertData } from '@mini-harness/plugin-api/configuration';
import type { ModelDirectory } from '../shared/pi-provider.ts';

export function setupAdministration(ctx: Context) {
  const changes = ctx.harnessChanges;
  const invalidate = () => changes.invalidate('models');
  changes.register('models');
  ctx.on('models/catalog-changed', invalidate);
  ctx.on('models/auth-changed', invalidate);
  ctx.on('models/recent-changed', invalidate);

  const catalog = ctx.harnessModels;
  const providerAdministration = () => ctx.get('harnessProviderAdministration');
  const admin = () => {
    const store = providerAdministration();
    if (!store) throw new DomainError('unavailable', 'Provider administration is disabled');
    return store;
  };
  ctx.harnessRoutes.register('GET', '/api/providers', async () => {
    const store = providerAdministration();
    if (!store) return [];
    await store.available();
    return store.providers();
  });
  ctx.harnessRoutes.register('GET', '/api/providers/:id/default-models', ({ params }) =>
    admin().defaultModels(providerId(params.id)),
  );
  ctx.harnessRoutes.register('POST', '/api/providers/discovery', async ({ body, signal }) =>
    admin().discoverModels(await body(), signal),
  );
  for (const method of ['PUT', 'DELETE']) {
    ctx.harnessRoutes.register(method, '/api/providers', async ({ body, signal }) => {
      const input: unknown = await body();
      assertData(input);
      signal.throwIfAborted();
      const store = admin();
      const id = await (method === 'PUT' ? store.saveProvider(input) : store.removeProvider(input));
      return { id };
    });
  }
  ctx.harnessRoutes.register('GET', '/api/models', async (): Promise<ModelDirectory> => {
    const models = await catalog.available();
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
  });
}
