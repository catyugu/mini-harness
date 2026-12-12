import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setup } from './setup.ts';

const plugin: Plugin.Object = {
  inject: ['harnessProfileScopes', 'harnessProfile', 'harnessSessionPersistence', 'harnessState'],
  provide: ['harnessSessions', 'harnessWorkspaceSessionRemoval'],
  apply: setup,
};

export default plugin;
