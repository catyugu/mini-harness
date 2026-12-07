import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { setup } from './server/setup.ts';

export const metadata: PluginInfo = {
  title: 'Plugins',
  description: 'Plugin management',
  browserStyles: ['packages/plugins/plugins/src/browser/style.css'],
  browser: 'packages/plugins/plugins/src/browser/setup.js',
};

const plugin: Plugin.Object = {
  inject: ['harnessProfile', 'harnessLoader', 'harnessRoutes', 'harnessGateway'],
  apply: setup,
};

export default plugin;
