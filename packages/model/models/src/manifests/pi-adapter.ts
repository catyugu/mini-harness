import type { Plugin } from 'mini-harness/cordis';
import { PiLlm } from '../server/pi-adapter.ts';

const plugin: Plugin.Object = {
  inject: ['harnessModels', 'harnessModelStore'],
  provide: ['harnessProviderAdministration'],
  async apply(ctx) {
    const store = ctx.harnessModelStore;
    const adapter = new PiLlm(store);
    const removeDefaults = await adapter.registerModels();
    ctx.effect(() => removeDefaults);
    ctx.effect(() => ctx.harnessModels.register(store, adapter, -1));
    ctx.provide('harnessProviderAdministration', store);
  },
};

export default plugin;
