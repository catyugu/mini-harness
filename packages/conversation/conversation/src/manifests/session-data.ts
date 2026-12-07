import type { PluginInfo } from '@mini-harness/plugin-api/descriptor';
import { setupSessionData } from '../server/setup.ts';

export const metadata: PluginInfo = {
  title: 'Session data',
  description: 'Live conversation selection and navigation',
  browser: 'packages/conversation/conversation/src/browser/session-data/setup.js',
};

export default {
  inject: ['harnessSessions', 'harnessConversationExecution', 'harnessChanges', 'harnessRoutes'],
  apply: setupSessionData,
};
