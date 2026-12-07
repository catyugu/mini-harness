import type { Plugin } from 'mini-harness/cordis';
import { setup } from '../server/setup.ts';

const plugin: Plugin.Object = {
  inject: ['harnessState', 'harnessProfileScopes', 'harnessProfile'],
  provide: ['harnessWorkspaces'],
  apply: setup,
};

export default plugin;
