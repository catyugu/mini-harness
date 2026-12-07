import type { Context } from 'mini-harness/cordis';
import { exportSessions, sessionNavigation } from '../navigation.ts';

const setup = (ctx: Context) => {
  const { miniSelection: state, miniSessions: sessions } = ctx;
  ctx.inject(['miniComposer'], (composer) => {
    composer.effect(() =>
      composer.miniComposer.command({
        name: 'export',
        group: 'Conversation',
        description: 'Export the current conversation',
        run() {
          const id = state.activeConversation;
          if (!id) throw new Error('Open a conversation to export it.');
          return exportSessions(sessions, [id], composer.fiber.signal);
        },
      }),
    );
  });
  sessionNavigation(ctx);
};

export default {
  inject: [
    'miniSelection',
    'harnessBrowser',
    'miniSessions',
    'miniWorkspaces',
    'miniLayout',
    'miniPages',
    'miniWorkspace',
    'miniSlots',
  ],
  apply: setup,
};
