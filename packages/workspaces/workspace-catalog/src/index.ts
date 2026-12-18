import { Service, type Plugin } from '@mini-harness/cordis';
import { applicationResources } from '@mini-harness/scopes';
import { WorkspaceCatalog } from './catalog.ts';

export default {
  inject: ['harnessState', 'harnessProfileScopes', 'harnessProfile'],
  provide: ['harnessWorkspaces'],
  apply(ctx) {
    const owner = applicationResources(ctx);
    const catalog = new WorkspaceCatalog(ctx);
    ctx.effect(function* () {
      yield ctx.harnessProfileScopes.register(owner, 'workspace', (id) => {
        const key = catalog.scope(id);
        return key && { key };
      });
      yield owner.provide('harnessWorkspaces', Service.track(catalog));
      yield () => catalog.close();
    });
    ctx.on('harness/quiesce', () => catalog.close());
  },
} satisfies Plugin.Object;
