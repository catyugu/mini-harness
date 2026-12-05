import type { SessionStore } from '@mini-harness/sessions/records';
import type { Attachment } from '@mini-harness/input/message';
import { imageMimeType, prepareInput } from '@mini-harness/input/prepare';
import { validateModelOptions } from '@mini-harness/llm/options';
import { DomainError } from '@mini-harness/platform/errors';
import type { RevisionInput } from './api.ts';
import type { PreparedRevision } from './execution-input.ts';
import type { RunInfo } from './shared/run-state.ts';
import { isUserRecord, transcriptMessage } from './transcript.ts';
import { userContent } from './user-content.ts';

export function prepareSubmission(
  registry: SessionStore,
  id: string,
  text: string,
  attachments?: Attachment[],
) {
  const { files, ...prepared } = prepareInput(text, attachments);
  registry.storeAttachments(id, files);
  return prepared;
}

function revisionTarget(
  registry: SessionStore,
  id: string,
  sourceEntryId: string,
  expectedLeafId: string | null,
) {
  if (
    typeof sourceEntryId !== 'string' ||
    !/^[a-f0-9]{8,64}$/i.test(sourceEntryId) ||
    (expectedLeafId !== null &&
      (typeof expectedLeafId !== 'string' || !/^[a-f0-9]{8,64}$/i.test(expectedLeafId)))
  )
    throw new DomainError('invalid_input', 'Invalid revision target');
  const target = registry.inspectLog(
    id,
    (log) => {
      if (log.leafId !== expectedLeafId)
        throw new DomainError('conflict', 'Conversation changed; refresh before editing');
      const source = log.branch().find((entry) => entry.id === sourceEntryId);
      if (!source) return;
      const data = transcriptMessage(source);
      if (!isUserRecord(data)) return;
      const { attachments } = userContent(data.message.content, data.presentation);
      return {
        parentId: source.parentId,
        images: attachments.flatMap(({ name, mimeType, data }) => (data ? [{ name, mimeType, data }] : [])),
        textFiles: attachments
          .filter((file) => !file.id && !imageMimeType.test(file.mimeType))
          .map(({ name }) => name),
      };
    },
    true,
  );
  if (!target) throw new DomainError('invalid_input', 'User message not found on active branch');
  return target;
}

export function prepareRevision(registry: SessionStore, id: string, input: RevisionInput): PreparedRevision {
  const target = revisionTarget(registry, id, input.sourceEntryId, input.expectedLeafId);
  const removed = input.removedImages ?? [];
  if (
    !Array.isArray(removed) ||
    removed.some((index) => !Number.isInteger(index) || index < 0 || index >= target.images.length)
  )
    throw new DomainError('invalid_input', 'Invalid original image selection');
  const attached = input.attachments ?? [];
  if (!Array.isArray(attached)) throw new DomainError('invalid_input', 'Invalid attachments');
  const missing = target.textFiles.filter(
    (name) =>
      !attached.some(
        (file) =>
          file?.name === name && typeof file.mimeType === 'string' && !imageMimeType.test(file.mimeType),
      ),
  );
  if (missing.length)
    throw new DomainError('invalid_input', 'Reattach the original text files: ' + missing.join(', '));
  const attachments = [...target.images.filter((_, index) => !removed.includes(index)), ...attached];
  validateModelOptions(input.model, input.thinkingLevel);
  return {
    input: {
      ...prepareSubmission(registry, id, input.message, attachments),
      origin: { source: 'user' },
      mode: 'queue',
      model: input.model,
      thinkingLevel: input.thinkingLevel,
    },
    parentId: target.parentId,
    expectedLeafId: input.expectedLeafId,
  };
}

export function recoverInput(registry: SessionStore, run: RunInfo) {
  const id = run.sessionId;
  const input = run.inputEntryId && transcriptMessage(registry.entry(id, run.inputEntryId));
  if (!input || !isUserRecord(input)) return;
  const { message, presentation, selection } = input;
  const attachments: Attachment[] = [],
    missing: string[] = [];
  for (const { name, mimeType, id: attachmentId, data } of userContent(message.content, presentation)
    .attachments) {
    const bytes = attachmentId && registry.readAttachment(id, attachmentId);
    if (bytes) attachments.push({ name, mimeType, data: bytes.toString('base64') });
    else if (data) attachments.push({ name, mimeType, data });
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
