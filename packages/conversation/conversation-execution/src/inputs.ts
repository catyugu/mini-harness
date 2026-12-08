import type { Sessions } from '@mini-harness/sessions/records';
import { entryIdPattern, type SessionLogReader } from '@mini-harness/sessions/log-api';
import type { Attachment } from '@mini-harness/input/message';
import { prepareInput } from '@mini-harness/input/prepare';
import { isThinkingLevel } from '@mini-harness/llm/vocabulary';
import { DomainError } from '@mini-harness/platform/errors';
import type { RetryInput, RevisionInput, RunSubmission } from './api.ts';
import type { RevisionSubmission } from './execution-input.ts';
import type { RunRecord } from './shared/stream.ts';
import { isUserRecord, transcriptMessage } from './transcript.ts';
import { originalAttachments } from './original-attachments.ts';
import { failedSubmission } from './inbox.ts';

export function prepareSubmission({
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
    model: model === undefined ? undefined : { provider: model.provider, id: model.id },
    thinkingLevel,
  };
}

function revisionTarget(log: SessionLogReader, sourceEntryId: string) {
  if (typeof sourceEntryId !== 'string' || !entryIdPattern.test(sourceEntryId))
    throw new DomainError('invalid_input', 'Invalid revision target');
  const source = log.branch().find((entry) => entry.id === sourceEntryId);
  const data = transcriptMessage(source);
  if (!source || !isUserRecord(data))
    throw new DomainError('invalid_input', 'User message not found on active branch');
  const attachments = originalAttachments(data.message.content, data.presentation);
  return {
    parentId: source.parentId,
    images: attachments.flatMap(({ name, mimeType, data }) => (data ? [{ name, mimeType, data }] : [])),
  };
}

export function prepareRevision(
  registry: Sessions,
  log: SessionLogReader,
  input: RevisionInput,
): RevisionSubmission {
  const target = revisionTarget(log, input.sourceEntryId);
  const removed = input.removedImages ?? [];
  if (
    !Array.isArray(removed) ||
    removed.some((index) => !Number.isInteger(index) || index < 0 || index >= target.images.length)
  )
    throw new DomainError('invalid_input', 'Invalid original image selection');
  const attached = input.attachments ?? [];
  if (!Array.isArray(attached)) throw new DomainError('invalid_input', 'Invalid attachments');
  const attachments = [...target.images.filter((_, index) => !removed.includes(index)), ...attached];
  const { files, ...prepared } = prepareSubmission({ ...input, attachments });
  registry.storeAttachments(log.sessionId, files);
  return {
    input: { ...prepared, origin: { source: 'user' } },
    revision: { parentId: target.parentId, expectedLeafId: input.expectedLeafId },
  };
}

function retrySubmission(registry: Sessions, run: RunRecord) {
  const { sessionId, inputEntryId } = run;
  if (inputEntryId === null) return registry.inspectLog(sessionId, (log) => failedSubmission(log, run.id));
  const input = transcriptMessage(registry.entry(sessionId, inputEntryId));
  if (isUserRecord(input) && input.runId === run.id)
    return {
      original: input.presentation,
      model: input.selection?.model,
      thinkingLevel: input.selection?.thinkingLevel,
    };
}

export function recoverInput(registry: Sessions, run: RunRecord): RetryInput | undefined {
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
    model,
    thinkingLevel,
  };
}
