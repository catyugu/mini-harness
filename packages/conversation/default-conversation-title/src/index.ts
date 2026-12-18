import type { Context, Plugin } from '@mini-harness/cordis';
import type { DeliveredInput } from '@mini-harness/input/shared';
import type { Sessions } from '@mini-harness/sessions';
import { firstUserInput } from '@mini-harness/session-transcript';

export default {
  inject: ['harnessSessions'],
  apply(ctx: Pick<Context, 'on'> & { harnessSessions: Pick<Sessions, 'get' | 'inspectLog' | 'rename'> }) {
    const { harnessSessions: sessions } = ctx;
    ctx.on('conversation/input-delivered', (event: DeliveredInput) => {
      if (event.source !== 'user') return;
      const session = sessions.get(event.sessionId);
      if (session?.titleSource !== 'auto' || session.title !== 'New conversation') return;
      const first = sessions.inspectLog(event.sessionId, firstUserInput);
      if (!first || first.id !== event.inputEntryId) return;
      const title = first.presentation.userText || first.presentation.label;
      if (title) sessions.rename(event.sessionId, title, 'auto');
    });
  },
} satisfies Plugin.Object;
