import type { Sessions } from '@mini-harness/sessions';
import type { DeliveredInput } from '@mini-harness/input/shared';
import type { Plugin } from '@mini-harness/cordis';
import { firstInputText } from '@mini-harness/session-transcript';

const plugin: Plugin.Object = {
  inject: ['harnessSessions'],
  apply(ctx) {
    const sessions: Sessions = ctx.harnessSessions;
    ctx.on('conversation/input-delivered', (event: DeliveredInput) => {
      if (event.source !== 'user') return;
      const { sessionId, inputEntryId } = event;
      const session = sessions.get(sessionId);
      if (session?.titleSource !== 'auto' || session.title !== 'New conversation') return;
      const title = sessions.inspectLog(sessionId, (log) => firstInputText(log, inputEntryId));
      if (title) sessions.rename(sessionId, title, 'auto');
    });
  },
};

export default plugin;
