import type { Plugin } from 'mini-harness/cordis';
import { setup } from './setup.ts';

const plugin: Plugin.Object = {
  inject: ['harnessProfileScopes', 'harnessProfile', 'harnessSessionPersistence'],
  provide: ['harnessSessions'],
  apply: setup,
};

export default plugin;
