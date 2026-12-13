import { contributeFrontend } from '@mini-harness/platform/modules';
import type { Plugin } from '@catyugu/mini-harness/cordis';
import { setupAdministration } from '../server/administration.ts';

export default {
  inject: ['harnessModels', 'harnessRoutes', 'harnessChanges', 'harnessLoader'],
  apply(ctx) {
    contributeFrontend(ctx, 'web', '@catyugu/mini-harness/client-models/frontend/web');
    return setupAdministration(ctx);
  },
} satisfies Plugin.Object;
