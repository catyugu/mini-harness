import type { Plugin } from 'mini-harness/cordis';
import { setup } from '../server/setup.ts';

export default {
  inject: ['harnessChanges', 'harnessSessions', 'harnessConversationExecution', 'harnessRoutes'],
  apply: setup,
} satisfies Plugin.Object;
