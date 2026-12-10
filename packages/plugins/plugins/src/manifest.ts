import type { Plugin } from 'mini-harness/cordis';
import { setup } from './server/setup.ts';

const plugin: Plugin.Object = {
  inject: ['harnessProfile', 'harnessLoader', 'harnessRoutes', 'harnessGateway'],
  apply: setup,
};

export default plugin;
