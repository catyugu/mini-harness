import type { Context } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type { SessionCommit, SessionStore } from '@mini-harness/sessions/records';
import { isRunning, type RunInfo } from './shared/run-state.ts';
import { tagScope, scopeTarget } from '@mini-harness/plugin-api/scopes';
import { terminal, type TaskContext, type TaskEvent, type TaskOptions } from '@mini-harness/tasks/api';
import { randomUUID } from 'node:crypto';
import { imageMimeType, prepareInput } from '@mini-harness/input/prepare';
import type { Attachment } from '@mini-harness/input/message';
import { validateModelOptions } from '@mini-harness/llm/options';
import { observe, type CapabilityObservation } from '@mini-harness/plugin-api/observations';
import { InvalidTranscript, isUserRecord, transcriptMessage } from './transcript.ts';
import { userContent } from './user-content.ts';
import { Inbox, inboxProjection } from './inbox.ts';
import { defaultMessageMode, messageModes } from './shared/queue.ts';
import { recordPublisher, type RunEvent } from './shared/stream.ts';
import { RunEvents } from './events.ts';
import { projectEntry, projectTimeline } from './history.ts';
import { recordRun, runRecords, settledPrefix } from './run-records.ts';
import { executionInput, type PreparedRevision } from './execution-input.ts';
import type { ConversationExecutionPort, RevisionInput, RunSubmission } from './api.ts';

const lanePrefix = 'conversation:';
const interruptReason = new DOMException('Interrupted by a new message', 'AbortError');

export class ConversationExecution implements ConversationExecutionPort {
  readonly events = new EventTarget();
  private readonly activeRuns = new Map<string, RunEvents>();

  constructor(
    private readonly ctx: Context,
    private readonly registry: SessionStore,
  ) {}

  private changed(id: string) {
    this.events.dispatchEvent(new CustomEvent('change', { detail: { id } }));
  }

  current(id: string) {
    const task = this.ctx.harnessTasks.active(lanePrefix + id);
    const run = this.activeRuns.get(id)?.handle;
    return run?.id === task?.id ? run : task;
  }

  private assertOpen() {
    if (this.ctx.harnessTasks.sealed || this.ctx.fiber.signal.aborted)
      throw new DomainError('unavailable', 'Conversation execution is closing');
  }

  private assertIdle(id: string) {
    this.registry.assertAvailable(id);
    this.assertOpen();
    if (this.current(id) || this.activeRuns.has(id))
      throw new DomainError('conflict', 'Conversation is already running');
  }

  private startTask<T>(
    provider: Context,
    id: string,
    work: (ctx: Context, task: TaskContext) => Promise<T>,
    policy?: Pick<TaskOptions, 'pool' | 'provider'>,
  ) {
    this.assertIdle(id);
    const lane = lanePrefix + id;
    return this.ctx.harnessTasks.start(
      {
        owner: lane,
        lane,
        provider: policy?.provider ?? provider,
        signal: AbortSignal.any([provider.fiber.signal, this.ctx.fiber.signal]),
        pool: policy?.pool,
      },
      (task) => this.withRunContext(id, task.signal, (ctx, signal) => work(ctx, { ...task, signal })),
    );
  }

  runTask<T>(provider: Context, id: string, work: (ctx: Context, task: TaskContext) => Promise<T>) {
    return this.startTask(provider, id, work).result;
  }

  private launch(id: string, revision?: PreparedRevision, accepted?: (info: RunInfo) => void) {
    const record = this.registry.assertAvailable(id);
    const log = this.registry.log(id);
    const pending = new Set(new Inbox(log).pending().map(({ id }) => id));
    const policy = this.ctx.harnessProfileScopes.context(`session:${id}`).bail('runs/policy', id);
    let run: RunEvents;
    const task = this.startTask(
      this.ctx,
      id,
      async (ctx, task) => {
        const strategy = ctx.get('harnessRunExecution');
        if (!strategy)
          throw new DomainError('unavailable', 'No conversation execution strategy is available');
        return strategy.provider.fiber.run(
          (signal) =>
            strategy.execute(
              ctx,
              record,
              executionInput(log, { ...task, signal }, (event) => run.publish(event), revision),
            ),
          task.signal,
        );
      },
      policy,
    );
    const result = task.result.finally(() => {
      if (run.writeError) throw run.writeError;
    });
    run = new RunEvents(id, { ...task, result }, pending, accepted);
    try {
      recordRun(this.registry, this.projectRun(id, run));
    } catch (error) {
      task.cancel(error);
      void result.catch(() => {});
      throw error;
    }
    this.activeRuns.set(id, run);
    this.changed(id);
    const ended = (answer?: string) => {
      if (run.writeError) return;
      const info = this.projectRun(id, run);
      this.observe(id, { type: 'run-ended', sessionId: id, run: info, answer: answer ?? info.error });
    };
    void result.then(ended, () => ended());
    return run.handle;
  }

  private projectRun(id: string, run: RunEvents): RunInfo {
    const { id: taskId, state, createdAt, startedAt, finishedAt, error } = run.handle.snapshot();
    return {
      id: taskId,
      sessionId: id,
      state,
      createdAt,
      startedAt,
      finishedAt,
      error,
      inputEntryId: run.inputEntryId,
      answerEntryId: run.answerEntryId,
      sequence: run.sequence,
    };
  }

  taskChanged({ type, task }: TaskEvent) {
    if (!task.lane?.startsWith(lanePrefix) || type === 'cancelling') return;
    const id = task.lane.slice(lanePrefix.length);
    const active = this.activeRuns.get(id);
    const run = active?.handle.id === task.id ? active : undefined;
    const ended = terminal(task.state);
    try {
      if (run && type === 'transition') {
        const info = this.projectRun(id, run);
        const failure = info.state === 'failed' && info.error;
        info.sequence += failure ? 2 : 1;
        if (ended) recordRun(this.registry, info);
        if (failure) run.publish({ type: 'error', error: failure });
        run.publish({ type: 'run', run: info });
        if (!run.started && task.state === 'running') {
          run.started = true;
          this.observe(id, { type: 'run-started', sessionId: id, run: info }, run.handle.signal);
        }
      }
    } catch (error) {
      if (run) {
        this.ctx.logger.error('Could not record run ' + task.id, error);
        run.writeError = new Error('Run settlement could not be saved', { cause: error });
        run.publish({ type: 'error', error: run.writeError.message });
      }
    } finally {
      if (ended) {
        if (run) {
          this.activeRuns.delete(id);
          run.close();
        }
        const interrupted = run?.handle.signal.reason === interruptReason;
        queueMicrotask(() => this.wake(id, interrupted ? undefined : run?.pending));
      }
      this.changed(id);
    }
  }

  private observe(id: string, event: CapabilityObservation, signal?: AbortSignal) {
    observe(this.ctx, event, signal, this.registry.runScope(id));
  }

  info(id: string) {
    const run = this.activeRuns.get(id);
    return run ? this.projectRun(id, run) : runRecords(this.registry, id, { limit: 1 })[0]?.data;
  }

  activity(id: string) {
    return this.activeRuns.get(id)?.activity() ?? { partial: '', tools: [], records: [] };
  }

  liveRecords(id: string, runId: string) {
    return recordPublisher((event) => {
      const run = this.activeRuns.get(id);
      if (!run || run.handle.id !== runId || terminal(run.handle.snapshot().state))
        throw new DomainError('not_found', 'Run not found');
      run.publish(event);
    });
  }

  committed(id: string, { entry, previousLeafId, leafId }: SessionCommit) {
    if (entry.id !== leafId) return;
    const message = transcriptMessage(entry);
    if (message?.inboxId) this.ctx.get('harnessChanges')?.invalidate('queue', id);
    const run = this.activeRuns.get(id);
    if (!run) return;
    const commit = projectEntry(this.registry.log(id), entry, run.handle.id);
    if (isUserRecord(message)) run.inputEntryId = entry.id;
    if (message?.message.role === 'assistant') run.answerEntryId = entry.id;
    run.publish({ type: 'branch', leafId, ...commit, forked: entry.parentId !== previousLeafId });
    if (!isUserRecord(message)) return;
    const source = message.origin.source;
    run.source ??= source;
    run.accepted?.(this.projectRun(id, run));
    this.observe(id, {
      type: 'input-accepted',
      sessionId: id,
      inputEntryId: entry.id,
      parentId: this.registry.get(id)?.parentId,
      source,
      runSource: run.source,
      model: message.selection?.model,
    });
  }

  settlements(id: string) {
    return runRecords(this.registry, id, { keyPrefix: settledPrefix }).map(({ data }) => data);
  }

  async wait(id: string, waitFor: ((taskId: string) => Promise<void>) | undefined, signal: AbortSignal) {
    const run = this.activeRuns.get(id);
    if (!run) return this.info(id);
    const taskId = run.handle.id;
    if (waitFor) await waitFor(taskId);
    else await this.ctx.harnessTasks.wait(taskId, signal);
    if (run.writeError) throw run.writeError;
    return this.projectRun(id, run);
  }

  remove(id: string) {
    return this.ctx.harnessTasks.removeOwner(lanePrefix + id);
  }

  private prepareInput(id: string, text: string, attachments?: Attachment[]) {
    const { files, ...prepared } = prepareInput(text, attachments);
    this.registry.storeAttachments(id, files);
    return prepared;
  }

  send(id: string, input: RunSubmission) {
    this.assertOpen();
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
      return { messageId, taskId: this.current(id)?.id, run: this.info(id), queue: inbox.queue() };
    if ((origin.source === 'user' || origin.source === 'plugin') && inbox.pending().length >= 16)
      throw new DomainError('conflict', 'Queue is full');
    validateModelOptions(input.model, input.thinkingLevel);
    const selection = { mode, origin, model: input.model, thinkingLevel: input.thinkingLevel };
    inbox.enqueue({
      id: messageId,
      ...selection,
      ...this.prepareInput(id, input.message, input.attachments),
    });
    const active = this.current(id);
    if (active && this.activeRuns.get(id)?.handle === active && mode === 'interrupt' && !inbox.paused)
      active.cancel(interruptReason);
    const task = active ?? this.wake(id);
    return { messageId, taskId: task?.id, run: this.info(id), queue: inbox.queue() };
  }

  stop(id: string) {
    this.assertOpen();
    this.registry.assertAvailable(id);
    const current = this.current(id);
    if (!current || this.activeRuns.get(id)?.handle === current) {
      new Inbox(this.registry.log(id)).pause();
    }
    return current?.cancel(new DOMException('Stopped by the user', 'AbortError')) ?? false;
  }

  private wake(id: string, previous?: ReadonlySet<string>) {
    if (this.current(id)) return;
    try {
      this.assertOpen();
      this.registry.assertAvailable(id);
      const inbox = new Inbox(this.registry.log(id));
      const pending = inbox.pending();
      if (inbox.paused || !pending.length) return;
      // Retry only when the previous executor advanced the inbox or new work arrived.
      if (previous && pending.length === previous.size && pending.every(({ id }) => previous.has(id))) return;
      return this.launch(id);
    } catch (error) {
      if (error instanceof DomainError && ['not_found', 'conflict', 'unavailable'].includes(error.code))
        return;
      this.ctx.logger.error('Could not wake conversation ' + id, error);
    }
  }

  recover() {
    for (const { id } of this.registry.list()) {
      if (this.current(id)) continue;
      const info = this.info(id);
      if (info && isRunning(info)) {
        const run: RunInfo = {
          ...info,
          state: 'interrupted',
          finishedAt: new Date().toISOString(),
          error: 'Run interrupted before settlement was recorded',
        };
        recordRun(this.registry, run);
        this.observe(id, { type: 'run-ended', sessionId: id, run });
      }
      try {
        if (
          this.registry.inspectLog(id, (log) => {
            const state = inboxProjection(log);
            return state.pending.size !== 0 && !state.paused;
          })
        )
          this.wake(id);
      } catch (error) {
        if (!(error instanceof InvalidTranscript)) throw error;
        this.ctx.logger.error('Could not recover conversation ' + id, error);
      }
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

  /** Revision preparation and task admission happen in one synchronous turn. */
  async reviseAndStart(id: string, input: RevisionInput) {
    this.assertIdle(id);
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
        const info = this.result(id, task.id)?.run;
        if (info) resolve(info);
        else reject(new Error('Revision settlement could not be saved'));
      };
      void task.result.then(settle, settle);
    });
  }

  retryInput(id: string, runId: string) {
    const run = this.info(id);
    if (run?.id !== runId || run.state !== 'failed')
      throw new DomainError('conflict', 'This run is no longer the failed conversation run');
    const input = run.inputEntryId && transcriptMessage(this.registry.entry(id, run.inputEntryId));
    if (!input || !isUserRecord(input)) return;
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
    return {
      message: presentation.userText,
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
    const run = runRecords(this.registry, id, { key: settledPrefix + runId })[0]?.data;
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
    const run = this.info(id);
    if (!run || run.id !== runId) throw new DomainError('not_found', 'Run not found');
    // An interrupted run recovered after restart has no volatile cursor.
    if (!Number.isSafeInteger(after) || after < 0 || (after > run.sequence && run.state !== 'interrupted'))
      throw new DomainError('invalid_input', 'Invalid event cursor');
    const snapshot = () => {
      const active = this.activeRuns.get(id);
      const info = active ? this.projectRun(id, active) : run;
      emit({
        type: 'snapshot',
        ...(this.history(id) ?? { timeline: [], leafId: null }),
        ...this.activity(id),
        run: info,
        sequence: info.sequence,
        runId,
        runSessionId: id,
      });
    };
    const active = this.activeRuns.get(id);
    if (active) return active.watch(after, emit, snapshot, end);
    snapshot();
    return () => {};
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
    this.assertOpen();
    this.registry.assertAvailable(id);
    return new Inbox(this.registry.log(id)).cancel(itemId);
  }

  private async withRunContext<T>(
    id: string,
    signal: AbortSignal,
    work: (ctx: Context, signal: AbortSignal) => Promise<T>,
  ) {
    const key = `session:${id}` as const;
    const scopes = this.ctx.harnessProfileScopes;
    await scopes.prepare(key, signal);
    signal.throwIfAborted();
    const scope = scopes.context(key);
    const keyForRun = this.registry.runScope(id)!;
    const fiber = tagScope(scope.extend(), keyForRun).inject([], () => {});
    try {
      await fiber;
      return await fiber.run(async (signal) => {
        for (const { context, callback } of fiber.ctx.events.listeners(
          'runs/setup',
          scopeTarget(fiber.ctx),
        )) {
          await context.fiber.run(async (signal) => {
            const release = await callback(fiber.ctx, id, signal);
            if (!release) return;
            if (signal.aborted) await release();
            else fiber.ctx.effect(() => context.effect(() => release));
          }, signal);
        }
        return work(fiber.ctx, signal);
      }, signal);
    } finally {
      await fiber.dispose();
    }
  }
}
