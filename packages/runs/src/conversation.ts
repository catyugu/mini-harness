import type { Context } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type { SessionStore } from '@mini-harness/sessions/records';
import type { RunInfo } from './shared/run-state.ts';
import { randomUUID } from 'node:crypto';
import { imageMimeType, prepareInput } from '@mini-harness/input/prepare';
import type { Attachment, InputSource } from '@mini-harness/input/message';
import { validateModelOptions } from '@mini-harness/llm/options';
import { observe } from '@mini-harness/plugin-api/observations';
import { transcriptMessage } from './transcript.ts';
import { userContent } from './user-content.ts';
import { Inbox, inboxProjection } from './inbox.ts';
import { defaultMessageMode, messageModes } from './shared/queue.ts';
import type { RunEvent } from './shared/stream.ts';
import { projectTimeline } from './history.ts';
import { runRecords } from './run-records.ts';
import { executionInput, type PreparedRevision } from './execution-input.ts';
import type { ConversationExecutionPort, RunPort, RunSubmission } from './api.ts';

export class ConversationExecution implements ConversationExecutionPort {
  constructor(
    private readonly ctx: Context,
    private readonly registry: SessionStore,
    private readonly runs: RunPort,
  ) {}

  private launch(id: string, revision?: PreparedRevision, accepted?: (info: RunInfo) => void) {
    const record = this.registry.assertAvailable(id);
    const inbox = new Inbox(this.registry.log(id));
    const pending = new Set(inbox.pending().map(({ id }) => id));
    let runSource: InputSource | undefined;
    const task = this.runs.start(this.ctx, id, async (ctx, work) => {
      const strategy = ctx.get('harnessRunExecution');
      if (!strategy) throw new DomainError('unavailable', 'No conversation execution strategy is available');
      const answer = await strategy.execute(
        ctx,
        record,
        executionInput(
          this.registry.log(id),
          work,
          (event) => {
            work.publish(event);
            if (event.type !== 'user') return;
            if (event.message.inboxId) this.ctx.get('harnessChanges')?.invalidate('queue', id);
            runSource ??= event.source;
            accepted?.(this.runs.info(id)!);
            observe(
              this.ctx,
              {
                type: 'input-accepted',
                sessionId: id,
                inputEntryId: event.message.id,
                parentId: record.parentId,
                source: event.source,
                runSource,
                model: event.model,
              },
              undefined,
              this.registry.runScope(id),
            );
          },
          revision,
        ),
      );
      work.publish({ type: 'complete', text: answer });
      return answer;
    });
    void task.result.then(
      () => this.wake(id, pending),
      () =>
        this.wake(
          id,
          pending,
          task.signal.reason instanceof DOMException &&
            task.signal.reason.message === 'Interrupted by a new message',
        ),
    );
    return task;
  }

  private prepareInput(id: string, text: string, attachments?: Attachment[]) {
    const { files, ...prepared } = prepareInput(text, attachments);
    this.registry.storeAttachments(id, files);
    return prepared;
  }

  send(id: string, input: RunSubmission) {
    this.runs.assertOpen();
    this.registry.assertAvailable(id);
    const origin = input.origin ?? { source: 'plugin' };
    const mode = input.mode ?? (origin.source === 'user' ? defaultMessageMode : 'queue');
    if (!messageModes.includes(mode)) throw new DomainError('invalid_input', 'Invalid message mode');
    const log = this.registry.log(id);
    const inbox = new Inbox(log);
    const messageId = input.messageId ?? randomUUID();
    if (typeof messageId !== 'string' || !messageId || messageId.length > 200)
      throw new DomainError('invalid_input', 'Invalid message ID');
    if (inbox.has(messageId))
      return { messageId, taskId: this.runs.current(id)?.id, run: this.runs.info(id), queue: inbox.queue() };
    if ((origin.source === 'user' || origin.source === 'plugin') && inbox.pending().length >= 16)
      throw new DomainError('conflict', 'Queue is full');
    validateModelOptions(input.model, input.thinkingLevel);
    const selection = { mode, origin, model: input.model, thinkingLevel: input.thinkingLevel };
    inbox.enqueue({
      id: messageId,
      ...selection,
      ...this.prepareInput(id, input.message, input.attachments),
    });
    const active = this.runs.current(id);
    if (active && this.runs.info(id)?.id === active.id && mode === 'interrupt' && !inbox.paused)
      active.cancel(new DOMException('Interrupted by a new message', 'AbortError'));
    const task = active ?? this.wake(id);
    return { messageId, taskId: task?.id, run: this.runs.info(id), queue: inbox.queue() };
  }

  stop(id: string) {
    this.runs.assertOpen();
    this.registry.assertAvailable(id);
    const current = this.runs.current(id);
    if (!current || this.runs.info(id)?.id === current.id) {
      new Inbox(this.registry.log(id)).pause();
    }
    return current?.cancel(new DOMException('Stopped by the user', 'AbortError')) ?? false;
  }

  wake(id: string, previous?: ReadonlySet<string>, interrupted = false) {
    if (this.runs.current(id)) return;
    try {
      this.registry.assertAvailable(id);
      const inbox = new Inbox(this.registry.log(id));
      const pending = inbox.pending();
      if (inbox.paused || !pending.length) return;
      // Retry only when the previous executor advanced the inbox or new work arrived.
      if (
        !interrupted &&
        previous &&
        pending.length === previous.size &&
        pending.every(({ id }) => previous.has(id))
      )
        return;
      return this.launch(id);
    } catch (error) {
      if (error instanceof DomainError && ['not_found', 'conflict', 'unavailable'].includes(error.code))
        return;
      this.ctx.logger.error('Could not wake conversation ' + id, error);
    }
  }

  recover() {
    for (const { id } of this.registry.list()) {
      if (
        this.registry.inspectLog(id, (log) => {
          const state = inboxProjection(log);
          return state.pending.size !== 0 && !state.paused;
        })
      )
        this.wake(id);
    }
  }

  private revisionTarget(id: string, sourceEntryId: string, expectedLeafId: string | null) {
    if (
      typeof sourceEntryId !== 'string' ||
      !/^[a-f0-9]{8,64}$/i.test(sourceEntryId) ||
      (expectedLeafId !== null &&
        (typeof expectedLeafId !== 'string' || !/^[a-f0-9]{8,64}$/i.test(expectedLeafId)))
    )
      throw new DomainError('invalid_input', 'Invalid revision target');
    const target = this.registry.inspectLog(
      id,
      (log) => {
        if (log.leafId !== expectedLeafId)
          throw new DomainError('conflict', 'Conversation changed; refresh before editing');
        const source = log.branch().find((entry) => entry.id === sourceEntryId);
        if (!source) return;
        const data = transcriptMessage(source);
        if (data?.message.role !== 'user') return;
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

  /** Revision preparation and task admission happen in one synchronous turn. */
  async reviseAndStart(id: string, input: Parameters<ConversationExecutionPort['reviseAndStart']>[1]) {
    this.runs.assertIdle(id);
    const target = this.revisionTarget(id, input.sourceEntryId, input.expectedLeafId);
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
    return new Promise<RunInfo>((resolve, reject) => {
      const task = this.launch(
        id,
        {
          input: {
            ...this.prepareInput(id, input.message, attachments),
            origin: { source: 'user' },
            mode: 'queue',
            model: input.model,
            thinkingLevel: input.thinkingLevel,
          },
          parentId: target.parentId,
          expectedLeafId: input.expectedLeafId,
        },
        resolve,
      );
      const settle = () => {
        const info = this.runs.settlement(id, task.id);
        if (info) resolve(info);
        else reject(new Error('Revision settlement could not be saved'));
      };
      void task.result.then(settle, settle);
    });
  }

  retryInput(id: string, runId: string) {
    const run = this.runs.info(id);
    if (run?.id !== runId || run.state !== 'failed')
      throw new DomainError('conflict', 'This run is no longer the failed conversation run');
    const input = run.inputEntryId && transcriptMessage(this.registry.entry(id, run.inputEntryId));
    if (!input || input.message.role !== 'user') return;
    const { message, presentation, selection } = input;
    const attachments: Attachment[] = [],
      missing: string[] = [];
    for (const { name, mimeType, id: attachmentId, data } of userContent(message.content, presentation)
      .attachments) {
      const bytes = attachmentId && this.registry.readAttachment(id, attachmentId);
      if (bytes) attachments.push({ name, mimeType, data: bytes.toString('base64') });
      else if (data) attachments.push({ name, mimeType, data });
      else missing.push(name);
    }
    const text = message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    return {
      message: presentation?.userText ?? text,
      attachments,
      missing,
      model: selection?.model,
      thinkingLevel: selection?.thinkingLevel,
    };
  }

  history(id: string, leafId?: string | null) {
    return this.registry.inspectLog(id, (log) => projectTimeline(log, runRecords(this.registry, id), leafId));
  }

  result(id: string, runId: string) {
    const run = this.runs.settlement(id, runId);
    if (!run) return;
    const answer =
      run.state === 'completed' && run.answerEntryId
        ? transcriptMessage(this.registry.entry(id, run.answerEntryId))?.message
        : undefined;
    return {
      run,
      answer:
        answer?.role === 'assistant'
          ? answer.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
          : undefined,
    };
  }

  watch(id: string, runId: string, after: number, emit: (event: RunEvent) => void, end?: () => void) {
    return this.runs.watch(
      id,
      runId,
      after,
      () => this.history(id) ?? { timeline: [], leafId: null },
      emit,
      end,
    );
  }

  hasInbox(id: string, messageId: string) {
    return this.registry.inspectLog(id, (log) => inboxProjection(log).seen.has(messageId)) ?? false;
  }

  queue(id: string, strict = true) {
    this.registry.assertAvailable(id);
    return this.registry.inspectLog(id, (log) => inboxProjection(log).queue(), strict) ?? [];
  }

  async cancelQueue(id: string, itemId?: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    this.runs.assertOpen();
    this.registry.assertAvailable(id);
    return new Inbox(this.registry.log(id)).cancel(itemId);
  }
}
