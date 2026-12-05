import type { SessionStore } from '@mini-harness/sessions/records';
import { transcriptMessage } from '@mini-harness/runs/transcript';

export function firstInputText(sessions: SessionStore, id: string, entryId: string) {
  if (sessions.get(id)?.titleSource !== 'auto') return;
  return sessions.inspectLog(id, (log) => {
    for (const entry of log.entries()) {
      const input = transcriptMessage(entry);
      if (input?.message.role !== 'user' || !input.inboxId || input.origin?.source !== 'user') continue;
      if (entry.id !== entryId) return;
      return (
        input.presentation?.userText ||
        input.presentation?.attachments[0]?.name ||
        input.message.content.find((part) => part.type === 'text')?.text
      );
    }
  });
}
