import type { Plugin } from '@mini-harness/cordis';
import { SessionFS } from './persistence.ts';

import { offlineUpgrade } from './metadata.ts';

export const cli = { options: {}, offlineUpgrade };

const plugin: Plugin.Object = {
  inject: ['harnessState'],
  provide: ['harnessSessionPersistence'],
  apply(ctx) {
    ctx.provide('harnessSessionPersistence', new SessionFS(ctx.harnessState.paths));
  },
};

export default plugin;
