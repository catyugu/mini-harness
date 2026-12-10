import type { Plugin } from 'mini-harness/cordis';
import { setup } from './server/setup.ts';

export const metadata = {
  browser: 'packages/client/file-preview/src/browser/setup.js',
};

const plugin: Plugin.Object = {
  inject: ['harnessRoutes', 'harnessWorkspaces', 'harnessProfileScopes', 'harnessFileAccess'],
  apply: setup,
};

export default plugin;
