import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setup } from './server/setup.ts';

const plugin: Plugin.Object = {
  inject: ['harnessRoutes', 'harnessWorkspaces', 'harnessProfileScopes', 'harnessFileAccess'],
  apply: setup,
};

export default plugin;
