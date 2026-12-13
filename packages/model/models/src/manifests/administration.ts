import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setupAdministration } from '../server/administration.ts';

export default {
  inject: ['harnessModels', 'harnessRoutes', 'harnessChanges', 'harnessLoader'],
  apply: setupAdministration,
} satisfies Plugin.Object;

export const metadata = {
  browser: {
    manifest: '@catyugu/mini-harness/client-models/browser-manifest',
    entry: '@catyugu/mini-harness/client-models/frontend/web',
  },
};
