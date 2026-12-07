import type { Plugin } from 'mini-harness/cordis';
import { setupAdministration } from '../server/administration.ts';

export const metadata = {
  browser: 'packages/model/models/src/browser/setup.js',
};

export default {
  inject: ['harnessModels', 'harnessRoutes', 'harnessChanges'],
  apply: setupAdministration,
} satisfies Plugin.Object;
