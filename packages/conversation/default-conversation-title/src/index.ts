import type { Sessions } from '@mini-harness/sessions';
import type { DeliveredInput } from '@mini-harness/input/shared';
import type { Plugin } from '@mini-harness/cordis';
import { firstInputText } from '@mini-harness/session-transcript';

function suggestedTitle(
  sessions: Pick<Sessions, 'get' | 'inspectLog'>,
  { sessionId, inputEntryId }: DeliveredInput,
) {
  const session = sessions.get(sessionId);
  if (session?.titleSource !== 'auto' || session.title !== 'New conversation') return;
  return sessions.inspectLog(sessionId, (log) => firstInputText(log, inputEntryId));
}

export default {
  inject: ['harnessSessions'],
  apply(ctx) {
    const sessions = ctx.harnessSessions;
    ctx.on('conversation/input-delivered', (event) => {
      if (event.source !== 'user') return;
      const title = suggestedTitle(sessions, event);
      if (title) sessions.rename(event.sessionId, title, 'auto');
    });
  },
} satisfies Plugin.Object;
