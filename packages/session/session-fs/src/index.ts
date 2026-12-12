import type { Plugin } from '@catyugu/mini-harness/cordis';
import { SessionFS } from './persistence.ts';

const plugin: Plugin.Object = {
  inject: ['harnessState'],
  provide: ['harnessSessionPersistence'],
  apply(ctx) {
    ctx.provide('harnessSessionPersistence', new SessionFS(ctx.harnessState.paths));
  },
};

export default plugin;
