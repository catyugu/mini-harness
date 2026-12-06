import type { Context } from 'mini-harness/cordis';
import { inProfileLifecycle } from '@mini-harness/plugin-api/profile';
import { applicationResources } from '@mini-harness/plugin-api/scopes';
import { WorkspaceCatalog } from './catalog.ts';

export function setup(ctx: Context) {
  const owner = applicationResources(ctx);
  const lifetime = ctx.fiber.signal;
  const catalog = new WorkspaceCatalog(ctx.harnessState.paths, {
    change: () => ctx.emit('workspaces/changed'),
    membership(id) {
      void ctx.harnessProfileScopes.changed(`workspace:${id}`).catch((error) => ctx.logger.error(error));
    },
    forgetScope: (id) => ctx.harnessProfile.forgetScopes([`workspace:${id}`], lifetime),
    isComposingProfile: () => inProfileLifecycle(ctx.harnessLoader),
  });
  ctx.effect(function* () {
    yield ctx.harnessProfileScopes.register(owner, 'workspace', (id) => {
      const key = catalog.scope(id);
      return key && { key };
    });
    yield owner.provide('harnessWorkspaces', catalog);
    yield () => catalog.close();
  });
  ctx.on('harness/quiesce', () => catalog.close());
}
