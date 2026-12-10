import type { Plugin } from 'mini-harness/cordis';
import { setup } from './server/setup.ts';

export const metadata = {
  browser: 'packages/client/settings/src/browser/setup.js',
};

const plugin: Plugin.Object = {
  inject: ['harnessProfile', 'harnessRoutes', 'harnessGateway'],
  apply: setup,
};

export default plugin;
