import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setup } from './server/setup.ts';

const plugin: Plugin.Object = {
  inject: ['harnessProfile', 'harnessRoutes', 'harnessGateway'],
  apply: setup,
};

export default plugin;
