import type { Plugin } from 'mini-harness/cordis';
import { applicationResources } from '@mini-harness/plugin-api/scopes';
import { ModelStore } from '../server/store.ts';

const plugin: Plugin.Object = {
  inject: ['harnessState'],
  provide: ['harnessModelStore'],
  async apply(ctx) {
    const store = new ModelStore(
      ctx.harnessState.paths.home,
      (kind) => {
        void ctx.parallel('models/source-changed', kind).catch((error) => ctx.logger.warn(String(error)));
      },
      (error) => ctx.logger.warn(String(error)),
    );
    ctx.effect(function* () {
      yield applicationResources(ctx).provide('harnessModelStore', store);
      yield () => store.close();
    });
    await store.refresh();
  },
};

export default plugin;
