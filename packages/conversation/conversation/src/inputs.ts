import { branchEntries } from '@mini-harness/sessions/projection';
import { randomUUID } from 'node:crypto';
import { entryIdPattern, type SessionLogReader } from '@mini-harness/sessions/log-api';
import { prepareInput } from '@mini-harness/input/prepare';
import { isThinkingLevel, type ModelOptions } from '@mini-harness/llm/vocabulary';
import { DomainError } from '@mini-harness/platform/errors';
import type { PreparedSubmission, RevisionInput, RunSubmission } from './api.ts';
import type { InboxItem } from './inbox.ts';
import { messageModes, type MessageMode } from './shared/stream.ts';
import { isInputOrigin, isUserRecord, transcriptMessage } from './transcript.ts';
import { inboxRecord } from './inbox.ts';

export function submissionIdentity(input: RunSubmission) {
  const origin = input.origin ?? { source: 'plugin' };
  if (!isInputOrigin(origin)) throw new DomainError('invalid_input', 'Invalid input origin');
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
): PreparedSubmission {
  const { files, ...prepared } = prepareSubmission(input);
  return {
    messageId,
    record: inboxRecord({
      type: 'enqueue',
      item: { ...prepared, id: messageId, mode, origin, ...(revision ? { revision } : {}) },
    }),
    attachments: files,
  };
}

function prepareSubmission(
  input: Pick<RunSubmission, 'message' | 'attachments' | 'model' | 'thinkingLevel'>,
) {
  const options = prepareModelOptions(input);
  const { message, attachments } = input;
  return {
    ...prepareInput(message, attachments),
    ...options,
  };
}

export function prepareModelOptions({ model, thinkingLevel }: ModelOptions) {
  if (thinkingLevel !== undefined && thinkingLevel !== null && !isThinkingLevel(thinkingLevel))
    throw new DomainError('invalid_input', 'Invalid thinking level');
  if (
    model !== undefined &&
    (!model ||
      typeof model !== 'object' ||
      typeof model.provider !== 'string' ||
      !model.provider ||
      model.provider.length > 160 ||
      (model.id !== undefined && (typeof model.id !== 'string' || !model.id || model.id.length > 160)))
  )
    throw new DomainError('invalid_input', 'Invalid model choice');
  return {
    ...(model === undefined ? {} : { model }),
    ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
  };
}

function revisionTarget(log: SessionLogReader, sourceEntryId: string) {
  if (typeof sourceEntryId !== 'string' || !entryIdPattern.test(sourceEntryId))
    throw new DomainError('invalid_input', 'Invalid revision target');
  const source = branchEntries(log).get(sourceEntryId);
  const data = transcriptMessage(source);
  if (!source || !isUserRecord(data))
    throw new DomainError('invalid_input', 'User message not found on active branch');
  return source.parentId;
}

export function prepareRevision(log: SessionLogReader, input: RevisionInput): PreparedSubmission {
  const parentId = revisionTarget(log, input.sourceEntryId);
  const submission = { ...input, origin: { source: 'user' as const } };
  return prepareInboxSubmission(submission, 'interrupt', submissionIdentity(submission), {
    parentId,
    expectedLeafId: input.expectedLeafId,
  });
}
