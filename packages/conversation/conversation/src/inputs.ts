import { branchEntry } from '@mini-harness/session-projection';
import { randomUUID } from 'node:crypto';
import { entryIdPattern, type SessionLogReader } from '@mini-harness/session-log';
import { prepareInput } from '@mini-harness/input/prepare';
import { modelOptions, type ModelOptions } from '@mini-harness/llm';
import { DomainError } from '@mini-harness/operation-error';
import type { RevisionInput, RunSubmission } from '@mini-harness/conversation-submission';
import type { InboxItem } from '@mini-harness/conversation-inbox';
import { messageModes, type MessageMode } from '@mini-harness/conversation-stream';
import { isUserRecord, transcriptMessage } from '@mini-harness/session-transcript';
import { MessageOriginSchema } from '@mini-harness/input';
import { Check } from 'typebox/value';
import { inboxRecord } from '@mini-harness/conversation-inbox';

export function submissionIdentity(input: RunSubmission) {
  const origin = input.origin ?? { source: 'plugin' };
  if (!Check(MessageOriginSchema, origin)) throw new DomainError('invalid_input', 'Invalid input origin');
  if (input.mode !== undefined && !messageModes.includes(input.mode))
    throw new DomainError('invalid_input', 'Invalid message mode');
  const messageId = input.messageId ?? randomUUID();
  if (typeof messageId !== 'string' || !messageId || messageId.length > 200)
    throw new DomainError('invalid_input', 'Invalid message ID');
  return { origin, messageId };
}

export function prepareInboxSubmission(
  input: RunSubmission,
  mode: MessageMode,
  { origin, messageId }: ReturnType<typeof submissionIdentity>,
  revision?: InboxItem['revision'],
) {
  const options = prepareModelOptions(input);
  const prepared = prepareInput(input.message, input.compose?.(messageId));
  return inboxRecord({
    type: 'enqueue',
    item: {
      ...prepared,
      ...options,
      id: messageId,
      mode,
      origin,
      ...(input.fingerprint === undefined ? {} : { fingerprint: input.fingerprint }),
      ...(revision ? { revision } : {}),
    },
  });
}

export function prepareModelOptions(input: ModelOptions) {
  const options = modelOptions([input]);
  if (typeof options === 'string') throw new DomainError('invalid_input', options);
  return options;
}

function revisionTarget(log: SessionLogReader, sourceEntryId: string) {
  if (typeof sourceEntryId !== 'string' || !entryIdPattern.test(sourceEntryId))
    throw new DomainError('invalid_input', 'Invalid revision target');
  const source = branchEntry(log, sourceEntryId);
  const data = transcriptMessage(source);
  if (!source || !isUserRecord(data))
    throw new DomainError('invalid_input', 'User message not found on active branch');
  return source.parentId;
}

export function prepareRevision(log: SessionLogReader, input: RevisionInput) {
  const parentId = revisionTarget(log, input.sourceEntryId);
  const submission = { ...input, origin: { source: 'user' as const } };
  return prepareInboxSubmission(submission, 'interrupt', submissionIdentity(submission), {
    parentId,
    expectedLeafId: input.expectedLeafId,
  });
}
