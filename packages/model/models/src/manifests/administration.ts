import type { Plugin } from 'mini-harness/cordis';
import { setupAdministration } from '../server/administration.ts';

export default {
  inject: ['harnessModels', 'harnessRoutes', 'harnessChanges'],
  apply: setupAdministration,
} satisfies Plugin.Object;
