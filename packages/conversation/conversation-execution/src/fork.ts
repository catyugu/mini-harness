import { RequestMessages } from '@mini-harness/llm/api';
import { DomainError } from '@mini-harness/platform/errors';
import { entryIdPattern, type SessionEntry, type SessionLogReader } from '@mini-harness/sessions/log-api';
import { modelMessages } from './model-context.ts';
import { pendingToolCalls, storedMessage, toolRecord } from './tool-journal.ts';
import { isUserRecord, messageRecord, transcriptMessage } from './transcript.ts';

export function assertHistoryPointer(value: unknown): asserts value is string | null {
  if (value !== null && (typeof value !== 'string' || !entryIdPattern.test(value)))
    throw new DomainError('invalid_input', 'Invalid history position');
}

export function assertCompleteHistory(
  log: SessionLogReader,
  branch: readonly SessionEntry[],
  leafId: string | null,
) {
  if (pendingToolCalls(log, branch).size)
    throw new DomainError('invalid_input', 'History position has unfinished tool calls');
  const messages = modelMessages(log, leafId);
  try {
    const checker = new RequestMessages();
    checker.append(messages);
    checker.complete();
  } catch (cause) {
    throw new DomainError('invalid_input', 'History position cannot be continued', { cause });
  }
}

export function snapshotEntries(log: SessionLogReader, branch: readonly SessionEntry[]) {
  return branch.map((entry): SessionEntry => {
    const data = transcriptMessage(entry);
    if (isUserRecord(data) && data.inboxId !== undefined) {
      const { inboxId, ...message } = data;
      return { ...entry, ...messageRecord(message) };
    }
    if (entry.type !== 'plugin-record' || toolRecord(entry)?.type !== 'accepted') return entry;
    const accepted = storedMessage(log, entry);
    if (accepted?.message.role !== 'toolResult') throw new Error('Invalid accepted tool result');
    const { message, runId } = accepted;
    return { ...entry, ...messageRecord({ message, runId }), attachments: entry.attachments };
  });
}
