import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { setup } from './setup.ts';

export const metadata: PluginInfo = {
  title: 'Browser transport',
  description: 'Browser startup and projections',
};

const plugin: Plugin.Object = {
  inject: ['harnessProfile', 'harnessLoader', 'harnessRoutes', 'harnessChanges'],
  provide: ['harnessGateway', 'harnessPluginChanges'],
  apply: setup,
};

export default plugin;
