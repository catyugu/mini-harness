import type { Sessions } from '@mini-harness/sessions/records';
import { isUserRecord, transcriptMessage } from '@mini-harness/conversation-execution/transcript';

export function firstInputText(sessions: Sessions, id: string, entryId: string) {
  if (sessions.get(id)?.titleSource !== 'auto') return;
  return sessions.inspectLog(id, (log) => {
    for (const entry of log.entries()) {
      const input = transcriptMessage(entry);
      if (!isUserRecord(input) || !input.messageId || input.origin.source !== 'user') continue;
      if (entry.id !== entryId) return;
      return input.presentation.userText || input.presentation.attachments[0]?.name;
    }
  });
}
