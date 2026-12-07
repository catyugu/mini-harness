import type { Plugin } from 'mini-harness/cordis';
import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { setupAdministration } from '../server/administration.ts';

export const metadata: PluginInfo = {
  title: 'Models',
  description: 'Model endpoints and credentials',
  browserStyles: ['packages/model/models/src/browser/style.css'],
  browser: 'packages/model/models/src/browser/setup.js',
};

export default {
  inject: ['harnessModels', 'harnessRoutes', 'harnessChanges'],
  apply: setupAdministration,
} satisfies Plugin.Object;
