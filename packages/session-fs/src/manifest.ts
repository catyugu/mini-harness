import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { SessionFS } from './persistence.ts';

export const metadata: PluginInfo = {
  title: 'Session FS',
  description: 'Local storage for conversation history and uploads',
};

const plugin: Plugin.Object = {
  inject: ['harnessState'],
  provide: ['harnessSessionPersistence'],
  apply(ctx) {
    ctx.provide('harnessSessionPersistence', new SessionFS(ctx.harnessState.paths));
  },
};

export default plugin;
