import type { SessionStore } from '@mini-harness/sessions/records';

export function firstInputText(sessions: SessionStore, id: string, entryId: string) {
  if (sessions.get(id)?.titleSource !== 'auto') return;
  const first = sessions.inspectLog(id, (log) =>
    log
      .entries()
      .find(
        (entry) =>
          entry.type === 'message' &&
          entry.inboxId &&
          entry.message.role === 'user' &&
          (entry.origin?.source ?? 'user') === 'user',
      ),
  );
  if (first?.type !== 'message' || first.id !== entryId) return;
  return (
    first.presentation?.userText ||
    first.presentation?.attachments[0]?.name ||
    first.message.content.find((part) => part.type === 'text')?.text
  );
}
