import { Service, type Context, type Plugin } from '@catyugu/mini-harness/cordis';
import { applicationResources } from '@mini-harness/plugin-api/scopes';
import { DomainError } from '@mini-harness/platform/errors';
import { WorkspaceCatalog } from './catalog.ts';

function setup(ctx: Context) {
  const owner = applicationResources(ctx);
  const lifetime = ctx.fiber.signal;
  const catalog = new WorkspaceCatalog(ctx, {
    change: () => void ctx.parallel('workspaces/changed').catch((error) => ctx.logger.error(error)),
    membership(id) {
      void ctx.harnessProfileScopes.changed(`workspace:${id}`).catch((error) => ctx.logger.error(error));
    },
    deleteSessions: (id) => {
      const remove = ctx.get('harnessWorkspaceSessionRemoval');
      if (!remove) throw new DomainError('unavailable', 'Session removal authority is unavailable');
      return remove(id);
    },
    forgetScope: (id) => ctx.harnessProfileScopes.forget([`workspace:${id}`], lifetime),
    assertRemovable: () => ctx.harnessProfile.assertWritable(),
  });
  ctx.effect(function* () {
    yield ctx.harnessProfileScopes.register(owner, 'workspace', (id) => {
      const key = catalog.scope(id);
      return key && { key };
    });
    yield owner.provide('harnessWorkspaces', Service.track(catalog));
    yield () => catalog.close();
  });
  ctx.on('harness/quiesce', () => catalog.close());
}

export default {
  inject: ['harnessState', 'harnessProfileScopes', 'harnessProfile'],
  provide: ['harnessWorkspaces'],
  apply: setup,
} satisfies Plugin.Object;
