import type { Sessions } from '@mini-harness/sessions/records';
import { entryIdPattern, type SessionLogReader } from '@mini-harness/sessions/log-api';
import type { Attachment } from '@mini-harness/input/message';
import { prepareInput } from '@mini-harness/input/prepare';
import { validateModelOptions } from '@mini-harness/llm/options';
import { DomainError } from '@mini-harness/platform/errors';
import type { RevisionInput } from './api.ts';
import type { OpeningInput } from './execution-input.ts';
import type { RunInfo } from './shared/stream.ts';
import { isUserRecord, transcriptMessage } from './transcript.ts';
import { originalAttachments } from './original-attachments.ts';

export function prepareSubmission(registry: Sessions, id: string, text: string, attachments?: Attachment[]) {
  const { files, ...prepared } = prepareInput(text, attachments);
  registry.storeAttachments(id, files);
  return prepared;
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
): OpeningInput {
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
  validateModelOptions(input.model, input.thinkingLevel);
  return {
    input: {
      ...prepareSubmission(registry, log.sessionId, input.message, attachments),
      origin: { source: 'user' },
      model: input.model,
      thinkingLevel: input.thinkingLevel,
    },
    revision: { parentId: target.parentId, expectedLeafId: input.expectedLeafId },
  };
}

export function recoverInput(registry: Sessions, run: RunInfo) {
  const id = run.sessionId;
  const input = run.inputEntryId && transcriptMessage(registry.entry(id, run.inputEntryId));
  if (!input || !isUserRecord(input)) return;
  const { presentation, selection } = input;
  const attachments: Attachment[] = [],
    missing: string[] = [];
  for (const { name, mimeType, id: attachmentId } of presentation.attachments) {
    const bytes = registry.readAttachment(id, attachmentId);
    if (bytes) attachments.push({ name, mimeType, data: bytes.toString('base64') });
    else missing.push(name);
  }
  return {
    message: presentation.userText,
    attachments,
    missing,
    model: selection?.model,
    thinkingLevel: selection?.thinkingLevel,
  };
}
