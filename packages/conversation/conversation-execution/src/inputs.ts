import type { Sessions } from '@mini-harness/sessions/records';
import { entryIdPattern, type SessionLogReader } from '@mini-harness/sessions/log-api';
import type { Attachment } from '@mini-harness/input/message';
import { prepareInput } from '@mini-harness/input/prepare';
import { validateModelOptions } from '@mini-harness/llm/options';
import { DomainError } from '@mini-harness/platform/errors';
import type { RetryInput, RevisionInput } from './api.ts';
import type { RevisionSubmission } from './execution-input.ts';
import type { RunInfo } from './shared/stream.ts';
import { isUserRecord, transcriptMessage } from './transcript.ts';
import { originalAttachments } from './original-attachments.ts';
import { failedSubmission } from './inbox.ts';

export function prepareSubmission(registry: Sessions, id: string, text: string, attachments?: Attachment[]) {
  const { files, ...prepared } = prepareInput(text, attachments);
  registry.storeAttachments(id, files);
  return prepared;
}

function revisionTarget(log: SessionLogReader, sourceEntryId: string) {
  if (typeof sourceEntryId !== 'string' || !entryIdPattern.test(sourceEntryId))
    throw new DomainError('invalid_input', 'Invalid revision target');
  const source = log.branch(log.leafId).find((entry) => entry.id === sourceEntryId);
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
  validateModelOptions(input);
  return {
    input: {
      ...prepareSubmission(registry, log.sessionId, input.message, attachments),
      origin: { source: 'user' },
      ...(input.model !== undefined && { model: input.model }),
      ...(input.thinkingLevel !== undefined && { thinkingLevel: input.thinkingLevel }),
    },
    revision: { parentId: target.parentId, expectedLeafId: input.expectedLeafId },
  };
}

function retrySubmission(registry: Sessions, run: RunInfo) {
  const { sessionId, inputEntryId } = run;
  if (inputEntryId === null) return registry.inspectLog(sessionId, (log) => failedSubmission(log, run.id));
  const input = transcriptMessage(registry.entry(sessionId, inputEntryId));
  if (isUserRecord(input) && input.runId === run.id) {
    const { selection } = input;
    return {
      original: input.presentation,
      ...(selection && {
        model: selection.model,
        thinkingLevel: selection.thinkingLevel ?? ('default' as const),
      }),
    };
  }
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
    ...(model !== undefined && { model }),
    ...(thinkingLevel !== undefined && { thinkingLevel }),
  };
}
