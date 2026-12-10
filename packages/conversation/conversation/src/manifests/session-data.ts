import { setupSessionData, setup as setupReplay } from '../server/setup.ts';

export default {
  inject: ['harnessSessions', 'harnessConversationExecution', 'harnessChanges', 'harnessRoutes'],
  apply(ctx: import('mini-harness/cordis').Context) {
    setupSessionData(ctx);
    setupReplay(ctx);
  },
};
