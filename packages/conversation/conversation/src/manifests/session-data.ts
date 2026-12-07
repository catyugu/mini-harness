import { setupSessionData, setup as setupReplay } from '../server/setup.ts';

export const metadata = {
  browser: 'packages/conversation/conversation/src/browser/services.js',
};

export default {
  inject: ['harnessSessions', 'harnessConversationExecution', 'harnessChanges', 'harnessRoutes'],
  apply(ctx: import('mini-harness/cordis').Context) {
    setupSessionData(ctx);
    setupReplay(ctx);
  },
};
