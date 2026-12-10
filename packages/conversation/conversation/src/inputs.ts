import { branchEntries } from '@mini-harness/sessions/projection';
import { randomUUID } from 'node:crypto';
import type { Sessions } from '@mini-harness/sessions/records';
import { entryIdPattern, type SessionLogReader } from '@mini-harness/sessions/log-api';
import type { Attachment } from '@mini-harness/input/message';
import { prepareInput } from '@mini-harness/input/prepare';
import { isThinkingLevel } from '@mini-harness/llm/vocabulary';
import { DomainError } from '@mini-harness/platform/errors';
import type { PreparedSubmission, RetryInput, RevisionInput, RunSubmission } from './api.ts';
import type { InboxItem } from './inbox.ts';
import { messageModes, type MessageMode, type RunInfo } from './shared/stream.ts';
import { isInputOrigin, isUserRecord, transcriptMessage } from './transcript.ts';
import { failedSubmission, inboxRecord } from './inbox.ts';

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

function prepareSubmission({
  message,
  attachments,
  model,
  thinkingLevel,
}: Pick<RunSubmission, 'message' | 'attachments' | 'model' | 'thinkingLevel'>) {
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
    ...prepareInput(message, attachments),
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

function retrySubmission(registry: Sessions, run: RunInfo) {
  if (run.inputEntryId === null)
    return registry.inspectLog(run.sessionId, (log) => failedSubmission(log, run.id));
}

export function recoverInput(registry: Sessions, run: RunInfo): RetryInput | undefined {
  const submission = retrySubmission(registry, run);
  if (!submission) return;
  const { original, model, thinkingLevel } = submission;
  const attachments: Attachment[] = [],
    missing: string[] = [];
  for (const { name, mimeType, id } of original.attachments) {
    const bytes = registry.readAttachment(run.sessionId, id);
    if (bytes) attachments.push({ name, mimeType, data: bytes.toString('base64') });
    else missing.push(name);
  }
  return {
    message: original.userText,
    attachments,
    missing,
    ...(model === undefined ? {} : { model }),
    ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
  };
}
