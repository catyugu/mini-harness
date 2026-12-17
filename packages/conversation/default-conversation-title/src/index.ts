import type { DeliveredInput } from '@mini-harness/input/shared';
import type { Plugin } from '@mini-harness/cordis';
import { firstInputText } from '@mini-harness/conversation-title-source';

const plugin: Plugin.Object = {
  inject: ['harnessSessions'],
  apply(ctx) {
    const sessions = ctx.harnessSessions;
    ctx.on('conversation/input-delivered', (event: DeliveredInput) => {
      if (event.source !== 'user') return;
      const { sessionId, inputEntryId } = event;
      if (sessions.get(sessionId)?.title !== 'New conversation') return;
      const title = firstInputText(sessions, sessionId, inputEntryId);
      if (title) sessions.rename(sessionId, title, 'auto');
    });
  },
};

export default plugin;
