import type { Sessions } from '@mini-harness/sessions';
import { defineProjection } from '@mini-harness/session-projection';
import { isUserRecord, transcriptMessage } from '@mini-harness/session-transcript';

const firstInput = defineProjection({
  source: 'log',
  initial: () => ({ value: undefined as { id: string; text: string | undefined } | undefined }),
  apply(state, entry) {
    if (state.value) return;
    const input = transcriptMessage(entry);
    if (isUserRecord(input) && input.messageId && input.origin.source === 'user')
      state.value = {
        id: entry.id,
        text: input.presentation.userText || input.presentation.label,
      };
  },
  view: (state) => state.value,
});

export function firstInputText(sessions: Sessions, id: string, entryId: string) {
  if (sessions.get(id)?.titleSource !== 'auto') return;
  return sessions.inspectLog(id, (log) => {
    const first = firstInput(log);
    return first?.id === entryId ? first.text : undefined;
  });
}
