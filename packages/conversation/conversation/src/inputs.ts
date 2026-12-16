import { branchEntry } from '@mini-harness/sessions/projection';
import { randomUUID } from 'node:crypto';
import { entryIdPattern, type SessionLogReader } from '@mini-harness/sessions/log-api';
import { prepareInput } from '@mini-harness/input/prepare';
import { ModelOptionsProperties, type ModelOptions } from '@mini-harness/llm';
import { DomainError } from '@mini-harness/platform/errors';
import type { RevisionInput, RunSubmission } from './index.ts';
import type { InboxItem } from './inbox.ts';
import { messageModes, type MessageMode } from './shared/stream.ts';
import { isUserRecord, transcriptMessage } from './transcript.ts';
import { MessageOriginSchema } from '@mini-harness/input';
import { Check } from 'typebox/value';
import { inboxRecord } from './inbox.ts';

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
  const parts = input.compose?.() ?? [];
  const resources = parts.flatMap((part) => part.resources ?? []);
  const prepared = {
    ...prepareInput(input.message, parts),
    ...options,
    ...(resources.length ? { resources: resources.map(({ id }) => id) } : {}),
  };
  return {
    messageId,
    record: {
      resources,
      ...inboxRecord({
        type: 'enqueue',
        item: { ...prepared, id: messageId, mode, origin, ...(revision ? { revision } : {}) },
      }),
    },
  };
}

export function prepareModelOptions({ model, thinkingLevel }: ModelOptions) {
  if (thinkingLevel !== undefined && !Check(ModelOptionsProperties.thinkingLevel, thinkingLevel))
    throw new DomainError('invalid_input', 'Invalid thinking level');
  if (model !== undefined && !Check(ModelOptionsProperties.model, model))
    throw new DomainError('invalid_input', 'Invalid model choice');
  return {
    ...(model === undefined ? {} : { model }),
    ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
  };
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
