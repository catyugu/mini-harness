import { contributeFrontend } from '@mini-harness/frontend-contribution';
import type { ModelPreference } from '@mini-harness/model-preference';
import type { Context } from '@mini-harness/cordis';
import { modelRemote } from './shared/endpoints.ts';
import type { ModelDirectory } from './shared.ts';

const inject = ['harnessModels', 'harnessRoutes', 'harnessChanges'];

function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/models/frontend/browser');
  const changes = ctx.harnessChanges;
  const invalidate = () => changes.invalidate('models');
  changes.register('models');
  ctx.on('models/catalog-changed', invalidate);
  ctx.on('models/auth-changed', invalidate);
  ctx.on('models/recent-changed', invalidate);
  ctx.on('profile/committed', invalidate);

  const catalog = ctx.harnessModels;
  ctx.harnessRoutes.expose(modelRemote, {
    directory: async (): Promise<ModelDirectory> => {
      const models = await catalog.available();
      const preference: ModelPreference | undefined = ctx.get('harnessModelPreference');
      const choice = preference?.recent();
      const recent =
        choice &&
        models.some(
          ({ configured, provider, id }) => configured && provider === choice.provider && id === choice.id,
        );
      return { models, recent: recent ? choice : null };
    },
  });
}

export default { inject, apply };
