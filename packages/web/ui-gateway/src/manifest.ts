import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setup } from './setup.ts';

const plugin: Plugin.Object = {
  inject: ['harnessProfile', 'harnessLoader', 'harnessRoutes', 'harnessChanges'],
  provide: ['harnessGateway'],
  apply: setup,
};

export default plugin;
