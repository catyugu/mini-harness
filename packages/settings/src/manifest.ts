import type { Plugin } from 'mini-harness/cordis';
import { setup } from './server/setup.ts';

export const metadata = {
  browserStyles: ['packages/settings/src/browser/style.css'],
  browser: 'packages/settings/src/browser/setup.js',
};

const plugin: Plugin.Object = {
  inject: ['harnessProfile', 'harnessRoutes', 'harnessGateway'],
  apply: setup,
};

export default plugin;
