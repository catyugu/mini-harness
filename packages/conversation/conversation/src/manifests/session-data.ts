import { setupSessionData } from '../server/setup.ts';

export const metadata = {
  browser: 'packages/conversation/conversation/src/browser/session-data/setup.js',
};

export default {
  inject: ['harnessSessions', 'harnessConversationExecution', 'harnessChanges', 'harnessRoutes'],
  apply: setupSessionData,
};
