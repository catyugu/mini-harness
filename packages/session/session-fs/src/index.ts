import type { Plugin } from '@mini-harness/cordis';
import type { Paths } from '@mini-harness/platform';
import { SessionFS } from './persistence.ts';

const plugin: Plugin.Object = {
  inject: ['harnessState'],
  provide: ['harnessSessionPersistence'],
  apply(ctx) {
    ctx.provide('harnessSessionPersistence', new SessionFS(ctx.harnessState.paths));
  },
};

export const offlineSessionHistory = (paths: Paths) => new SessionFS(paths).scanOffline();

export default plugin;
