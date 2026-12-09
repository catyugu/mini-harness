import { eventDelivery, hasEvent, pendingEvents, postEvent, type SessionEvent } from './session-events.ts';
import type { Context } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import { freezeJson } from '@mini-harness/platform/json';
import type { SessionCommit, SessionHistoryPosition, Sessions } from '@mini-harness/sessions/records';
import { tagScope, scopeTarget } from '@mini-harness/plugin-api/scopes';
import { terminal, type TaskContext, type TaskEvent, type TaskOptions } from '@mini-harness/tasks/api';
import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import { randomUUID } from 'node:crypto';
import { isInputOrigin, isUserRecord, transcriptMessage } from './transcript.ts';
import { prepareRevision, prepareSubmission, recoverInput } from './inputs.ts';
import {
  assertNoPendingInput,
  failedSubmission,
  Inbox,
  inboxNamespace,
  inboxProjection,
  inboxRecord,
} from './inbox.ts';
import { isRunning, messageModes, recordPublisher, type RunEvent, type RunInfo } from './shared/stream.ts';
import { ActiveRun } from './events.ts';
import { projectEntry, projectTimeline } from './history.ts';
import { projectTool, type ToolContentProjection } from './tool-projection.ts';
import { recordRun, runAnswer, RunHistory, runRecord, runNamespace } from './run-records.ts';
import { withExecutionInput, type RevisionSubmission } from './execution-input.ts';
import { entryIdPattern } from '@mini-harness/sessions/log-api';
import type {
  BranchSelectionInput,
  ConversationExecutionPort,
  PreparedSubmission,
  RevisionInput,
  RunSubmission,
} from './api.ts';

const lanePrefix = 'conversation:';
const interruptReason = new DOMException('Interrupted by a new message', 'AbortError');

function assertHistoryPointer(value: unknown): asserts value is string | null {
  if (value !== null && (typeof value !== 'string' || !entryIdPattern.test(value)))
    throw new DomainError('invalid_input', 'Invalid history position');
}

export class ConversationExecution implements ConversationExecutionPort {
  private readonly activeRuns = new Map<string, ActiveRun>();
  private readonly waking = new Set<string>();
  private readonly runHistories = new WeakMap<SessionHistoryPosition, RunHistory>();

  constructor(
    private readonly ctx: Context,
    private readonly registry: Sessions,
  ) {}

  private changed(id: string) {
    void this.ctx
      .parallel('conversation/execution-changed', id)
      .catch((error) => this.ctx.logger.error(error));
  }

  busy(id: string) {
    return this.laneTask(id) !== undefined;
  }

  currentRun(id: string) {
    return this.activeRuns.get(id)?.handle;
  }

  private laneTask(id: string) {
    return this.ctx.harnessTasks.active(lanePrefix + id);
  }

  private assertOpen() {
    if (this.ctx.harnessTasks.sealed || this.ctx.fiber.signal.aborted)
      throw new DomainError('unavailable', 'Conversation execution is closing');
  }

  private assertIdle(id: string) {
    this.registry.assertAvailable(id);
    this.assertOpen();
    if (this.laneTask(id) || this.activeRuns.has(id))
      throw new DomainError('conflict', 'Conversation is already running');
  }

  private startTask<T>(
    provider: Context,
    id: string,
    work: (ctx: Context, task: TaskContext) => Promise<T>,
    options?: Pick<TaskOptions, 'pool'>,
  ) {
    this.assertIdle(id);
    const lane = lanePrefix + id;
    return this.ctx.harnessTasks.start(
      {
        owner: lane,
        lane,
        ...options,
        onEvent: (event) => this.taskChanged(id, event),
        provider: this.ctx,
        signal: provider.fiber.signal,
      },
      (task) =>
        this.withRunContext(id, task, (ctx) =>
          provider.fiber === this.ctx.fiber ? work(ctx, task) : task.runIn(provider, () => work(ctx, task)),
        ),
    );
  }

  runTask<T>(provider: Context, id: string, work: (ctx: Context, task: TaskContext) => Promise<T>) {
    return this.startTask(provider, id, work);
  }

  private launch(
    id: string,
    {
      revision,
      accepted,
    }: {
      revision?: RevisionSubmission;
      accepted?: (info: RunInfo) => void;
    } = {},
  ) {
    this.registry.assertAvailable(id);
    const log = this.registry.log(id);
    const position = this.registry.historyPosition(id);
    const unfinished = position && this.runHistory(id, position, log)?.unfinished();
    if (unfinished) {
      const interrupted = this.interruptedRun(log, unfinished);
      recordRun(this.registry, interrupted);
      this.runEnded(interrupted);
    }
    const pending = new Set([...new Inbox(log).pending().map(({ id }) => id), ...pendingEvents(log)]);
    const policy = this.ctx.harnessProfileScopes.context(`session:${id}`).bail('runs/policy', id);
    let run: ActiveRun;
    const task = this.startTask(
      this.ctx,
      id,
      async (ctx, task) => {
        const strategy = ctx.get('harnessRunExecution');
        if (!strategy)
          throw new DomainError('unavailable', 'No conversation execution strategy is available');
        return task.runIn(strategy.provider, () =>
          withExecutionInput(
            ctx,
            log,
            task,
            (event) => run.publish(event),
            (input) => strategy.execute(ctx, id, input),
            () => this.inputRestriction(id),
            revision,
          ),
        );
      },
      policy,
    );
    const result = task.result.finally(() => {
      if (run.writeError) throw run.writeError;
    });
    run = new ActiveRun({ ...task, result }, pending, accepted);
    void result.catch(() => {});
    try {
      recordRun(this.registry, this.projectRun(id, run));
    } catch (error) {
      task.cancel(error);
      throw error;
    }
    this.activeRuns.set(id, run);
    this.changed(id);
    return run.handle;
  }

  private projectRun(id: string, run: ActiveRun): RunInfo {
    const { id: taskId, state, createdAt, startedAt, finishedAt, error } = run.handle.snapshot();
    return {
      id: taskId,
      sessionId: id,
      state,
      createdAt,
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(finishedAt === undefined ? {} : { finishedAt }),
      ...(error === undefined ? {} : { error }),
      inputEntryId: run.inputEntryId,
      ...(run.answerEntryId === undefined ? {} : { answerEntryId: run.answerEntryId }),
      sequence: run.sequence,
    };
  }

  private taskChanged(id: string, { type, task }: TaskEvent) {
    if (type === 'cancelling') return;
    const active = this.activeRuns.get(id);
    const run = active?.handle.id === task.id ? active : undefined;
    const ended = terminal(task.state);
    try {
      if (run && type === 'transition') {
        const info = this.projectRun(id, run);
        info.sequence++;
        if (ended) {
          try {
            recordRun(this.registry, info);
          } catch (error) {
            run.writeError = new Error('Run settlement could not be saved', { cause: error });
            this.ctx.logger.error('Could not record run ' + task.id, error);
          }
        }
        run.publish({ type: 'run', run: info });
      }
    } finally {
      if (ended) {
        if (run) {
          this.activeRuns.delete(id);
          run.close();
          if (!run.writeError) this.runEnded(this.projectRun(id, run));
        }
        const interrupted = run?.handle.signal.reason === interruptReason;
        if (!run?.writeError) queueMicrotask(() => this.wake(id, interrupted ? undefined : run?.pending));
      }
      this.changed(id);
    }
  }

  private runEnded(run: RunInfo) {
    const target = scopeTarget(this.ctx, this.registry.runScope(run.sessionId));
    void this.ctx.parallel(target, 'runs/ended', run).catch(this.reportObserverError);
  }

  private readonly reportObserverError = (error: unknown) =>
    this.ctx.logger.warn(
      error instanceof AggregateError ? error.errors.map(String).join('\n') : String(error),
    );

  private runHistory(id: string, position: SessionHistoryPosition, log?: SessionLogReader) {
    let runs = this.runHistories.get(position);
    if (!runs && position.hasRecords(runNamespace)) {
      const records = log
        ? log.entries().flatMap((entry) => runRecord(entry) ?? [])
        : this.registry.pluginRecords<RunInfo>(id, runNamespace);
      runs = new RunHistory(records);
      this.runHistories.set(position, runs);
    }
    return runs;
  }

  info(id: string) {
    const run = this.activeRuns.get(id);
    if (run) return this.projectRun(id, run);
    if (this.registry.logError(id)) return;
    const position = this.registry.historyPosition(id);
    if (!position) return;
    const runs = this.runHistory(id, position);
    if (!runs) return;
    const latest = runs.latest(position);
    if (
      latest?.state === 'failed' &&
      (latest.inputEntryId !== null ||
        this.registry.inspectLog(id, (log) => failedSubmission(log, latest.id) !== undefined))
    )
      return { ...latest, retryable: true } as const;
    return latest;
  }

  committed(id: string, { entry, previousLeafId, leafId }: SessionCommit) {
    const position = this.registry.historyPosition(id);
    if (position) {
      const saved = runRecord(entry);
      const runs = this.runHistories.get(position);
      if (runs) {
        if (saved) runs.remember(saved);
      } else this.runHistory(id, position);
    }
    const run = this.activeRuns.get(id);
    let inboxChanged = entry.type === 'plugin-record' && entry.namespace === inboxNamespace;
    if (run && entry.id === leafId) {
      try {
        const message = transcriptMessage(entry);
        if (message?.runId === run.handle.id) {
          if (isUserRecord(message)) {
            run.inputEntryId = entry.id;
            if (message.messageId) inboxChanged = true;
            else run.takeRevisionReceipt()?.(this.projectRun(id, run));
          } else if (message.message.role === 'assistant') {
            run.answerEntryId = entry.id;
          }
        }
        if (eventDelivery(entry)?.runId === run.handle.id && run.inputEntryId === null)
          run.inputEntryId = entry.id;
        const commit = projectEntry(this.registry.log(id), entry, this.toolContent(id));
        run.publish({ type: 'branch', leafId, ...commit, forked: entry.parentId !== previousLeafId });
      } catch (error) {
        this.ctx.logger.error('Could not process conversation commit ' + entry.id, error);
        run.resetReplay();
      }
    }
    if (inboxChanged) this.ctx.emit('conversation/inbox-changed', id);
  }

  settlements(id: string) {
    const position = this.registry.historyPosition(id);
    return (
      (position &&
        this.runHistory(id, position)
          ?.settlements()
          .map(({ data }) => data)) ??
      []
    );
  }

  remove(id: string) {
    return this.ctx.harnessTasks.removeOwner(lanePrefix + id);
  }

  prepare(
    input: Omit<RunSubmission, 'target'> & { mode: NonNullable<RunSubmission['mode']> },
  ): PreparedSubmission {
    this.assertOpen();
    const { mode, origin = { source: 'plugin' }, messageId = randomUUID() } = input;
    if (!isInputOrigin(origin)) throw new DomainError('invalid_input', 'Invalid input origin');
    if (!messageModes.includes(mode)) throw new DomainError('invalid_input', 'Invalid message mode');
    if (typeof messageId !== 'string' || !messageId || messageId.length > 200)
      throw new DomainError('invalid_input', 'Invalid message ID');
    const { files, ...prepared } = prepareSubmission(input);
    return {
      messageId,
      record: inboxRecord({
        type: 'enqueue',
        item: { ...prepared, id: messageId, mode, origin },
      }),
      attachments: files,
    };
  }

  inputRestriction(id: string) {
    return this.ctx.bail(
      scopeTarget(this.ctx, this.registry.runScope(id)),
      'conversation/input-restriction',
      id,
    );
  }

  private assertInputAllowed(id: string) {
    const reason = this.inputRestriction(id);
    if (reason) throw new DomainError('conflict', reason);
  }

  send(id: string, input: RunSubmission) {
    this.assertOpen();
    this.registry.assertAvailable(id);
    const origin = input.origin ?? { source: 'plugin' };
    if (input.mode !== undefined && !messageModes.includes(input.mode))
      throw new DomainError('invalid_input', 'Invalid message mode');
    const log = this.registry.log(id);
    const inbox = new Inbox(log);
    const messageId = input.messageId ?? randomUUID();
    if (typeof messageId !== 'string' || !messageId || messageId.length > 200)
      throw new DomainError('invalid_input', 'Invalid message ID');
    if (inbox.has(messageId)) return messageId;
    if (origin.source === 'user') this.assertInputAllowed(id);
    const target = input.target;
    if (target !== undefined) {
      if (
        !target ||
        typeof target !== 'object' ||
        Array.isArray(target) ||
        Object.hasOwn(target, 'leafId') === Object.hasOwn(target, 'runId')
      )
        throw new DomainError('invalid_input', 'Invalid input target');
      if ('leafId' in target) {
        assertHistoryPointer(target.leafId);
        if (log.leafId !== target.leafId)
          throw new DomainError('conflict', 'Conversation changed; refresh before sending');
      } else {
        if (typeof target.runId !== 'string' || !target.runId)
          throw new DomainError('invalid_input', 'Invalid Run target');
        const run = this.info(id);
        if (!run || !isRunning(run) || run.id !== target.runId)
          throw new DomainError('conflict', 'Conversation Run changed; refresh before sending');
      }
    }
    const scope = scopeTarget(this.ctx, this.registry.runScope(id));
    const preferredMode =
      input.mode ??
      (origin.source === 'user' ? this.ctx.bail(scope, 'runs/default-message-mode') : undefined);
    const mode = inbox.admit(origin, preferredMode);
    const prepared = this.prepare({ ...input, origin, mode, messageId });
    this.registry.storeAttachments(id, prepared.attachments);
    log.append(prepared.record);
    this.wake(id);
    return messageId;
  }

  postEvent(id: string, event: SessionEvent) {
    this.assertOpen();
    this.registry.assertAvailable(id);
    postEvent(this.registry.log(id), event);
    this.wake(id);
  }

  hasEvent(id: string, event: Pick<SessionEvent, 'namespace' | 'key'>) {
    return this.registry.inspectLog(id, (log) => hasEvent(log, event));
  }

  stop(id: string, runId: string) {
    const current = this.currentRun(id);
    if (current?.id !== runId || current.signal.aborted || terminal(current.snapshot().state)) return false;
    this.assertOpen();
    new Inbox(this.registry.log(id)).pause();
    return current.cancel(new DOMException('Stopped by the user', 'AbortError'));
  }

  wake(id: string, previous?: ReadonlySet<string>): ReturnType<ConversationExecutionPort['wake']> {
    const run = this.activeRuns.get(id);
    const active = run?.handle;
    if (this.waking.has(id) || (!active && this.laneTask(id))) return active;
    this.waking.add(id);
    try {
      this.assertOpen();
      this.registry.assertAvailable(id);
      if (this.inputRestriction(id)) return active;
      const log = this.registry.log(id);
      const inbox = new Inbox(log);
      const pending = inbox.pending();
      if (run) {
        if (!inbox.paused && pending.some(({ id, mode }) => mode === 'interrupt' && !run.pending.has(id)))
          run.handle.cancel(interruptReason);
        return run.handle;
      }
      const work = [...pending.map(({ id }) => id), ...pendingEvents(log)];
      if (inbox.paused || !work.length) return;
      // Retry only when the previous executor advanced pending work or new work arrived.
      if (previous && work.length === previous.size && work.every((id) => previous.has(id))) return;
      return this.launch(id);
    } catch (error) {
      if (error instanceof DomainError && ['not_found', 'conflict', 'unavailable'].includes(error.code))
        return;
      this.ctx.logger.error('Could not wake conversation ' + id, error);
    } finally {
      this.waking.delete(id);
    }
  }

  recover() {
    for (const { id } of this.registry.list()) {
      if (this.laneTask(id) || this.registry.logError(id)) continue;
      try {
        const position = this.registry.historyPosition(id);
        const { interrupted, wake } = this.registry.inspectLog(id, (log) => {
          const runs = position && this.runHistory(id, position, log);
          if (runs && position) runs.latest(position);
          const unfinished = runs?.unfinished();
          const inbox = inboxProjection(log);
          const interrupted = unfinished && this.interruptedRun(log, unfinished);
          return {
            interrupted,
            wake: !inbox.paused && (inbox.pending.size > 0 || pendingEvents(log).length > 0),
          };
        });
        if (interrupted) {
          recordRun(this.registry, interrupted);
          this.runEnded(interrupted);
        }
        if (wake) this.wake(id);
      } catch (error) {
        this.ctx.logger.error('Could not recover conversation ' + id, error);
      }
    }
  }

  private interruptedRun(log: SessionLogReader, run: RunInfo): RunInfo {
    const input = log
      .branch()
      .reverse()
      .find((entry) => {
        const message = transcriptMessage(entry);
        return (isUserRecord(message) && message.runId === run.id) || eventDelivery(entry)?.runId === run.id;
      });
    return {
      ...run,
      inputEntryId: input?.id ?? run.inputEntryId,
      state: 'interrupted',
      finishedAt: new Date().toISOString(),
      error: 'Run interrupted before settlement was recorded',
    };
  }

  async reviseAndStart(id: string, input: RevisionInput) {
    this.assertOpen();
    this.registry.assertAvailable(id);
    this.assertInputAllowed(id);
    const log = this.registry.log(id);
    assertHistoryPointer(input.expectedLeafId);
    assertNoPendingInput(log);
    if (!log.branch().some(({ id }) => id === input.expectedLeafId))
      throw new DomainError('conflict', 'Conversation branch changed; refresh before editing');
    const active = this.currentRun(id);
    if (!active) this.assertIdle(id);
    if (this.waking.has(id)) throw new DomainError('conflict', 'Conversation operation is in progress');
    const revision = prepareRevision(this.registry, log, input);
    this.waking.add(id);
    try {
      if (active) {
        active.cancel(interruptReason);
        try {
          await active.result;
        } catch (error) {
          if (error !== active.signal.reason) throw error;
        }
      }
      this.assertIdle(id);
      assertNoPendingInput(log);
      const result = Promise.withResolvers<RunInfo>();
      const task = this.launch(id, { revision, accepted: result.resolve });
      const settle = () => {
        const info = this.settlement(id, task.id);
        if (!info) throw new Error('Revision settlement could not be saved');
        result.resolve(info);
      };
      void task.result.then(settle, settle).catch(result.reject);
      return result.promise;
    } finally {
      this.waking.delete(id);
      if (!this.currentRun(id)) this.wake(id);
    }
  }

  private withHistoryChange<T>(
    id: string,
    expectedLeafId: string | null,
    apply: (log: SessionLogReader) => T,
  ) {
    this.assertIdle(id);
    assertHistoryPointer(expectedLeafId);
    return this.registry.inspectLog(id, (log) => {
      assertNoPendingInput(log);
      if (log.leafId !== expectedLeafId)
        throw new DomainError(
          'conflict',
          'Conversation changed; refresh before editing or selecting history',
        );
      return apply(log);
    });
  }

  selectBranch(id: string, { leafId, expectedLeafId }: BranchSelectionInput) {
    assertHistoryPointer(leafId);
    this.withHistoryChange(id, expectedLeafId, (log) => log.branch(leafId));
    if (leafId !== expectedLeafId) this.registry.log(id).select(leafId, expectedLeafId);
  }

  toolCallParent(id: string, runId: string, callId: string) {
    if (this.currentRun(id)?.id !== runId)
      throw new DomainError('not_found', 'Tool call not found in active conversation history');
    return this.registry.inspectLog(id, (log) => {
      for (let entryId = log.leafId; entryId !== null; ) {
        const entry = log.entry(entryId)!;
        const message = transcriptMessage(entry);
        if (
          message?.runId === runId &&
          message.message.role === 'assistant' &&
          message.message.content.some((part) => part.type === 'toolCall' && part.id === callId)
        )
          return entry.parentId;
        entryId = entry.parentId;
      }
      throw new DomainError('not_found', 'Tool call not found in active conversation history');
    });
  }

  retry(id: string, runId: string, expectedLeafId: string | null) {
    this.assertIdle(id);
    this.assertInputAllowed(id);
    const log = this.registry.log(id);
    if (log.leafId !== expectedLeafId)
      throw new DomainError('conflict', 'Conversation changed; refresh before retrying');
    const run = this.info(id);
    if (run?.id !== runId || run.state !== 'failed' || run.inputEntryId === null)
      throw new DomainError('conflict', 'No accepted failed Run to continue');
    new Inbox(log).resume();
    this.postEvent(id, {
      namespace: 'conversation',
      key: 'retry:' + runId,
      title: 'Retry',
      text: 'Continue.',
    });
  }

  retryInput(id: string, runId: string) {
    const run = this.info(id);
    if (run?.id !== runId || run.state !== 'failed')
      throw new DomainError('conflict', 'This run is no longer the failed conversation run');
    return recoverInput(this.registry, run);
  }

  private toolContent(sessionId: string): ToolContentProjection {
    let target: Context | undefined;
    return (tool, content) =>
      projectTool((target ??= scopeTarget(this.ctx, this.registry.runScope(sessionId))), {
        sessionId,
        tool,
        content,
      });
  }

  private projectHistory(id: string, leafId?: string | null) {
    this.registry.assertAvailable(id);
    const position = this.registry.historyPosition(id);
    return this.registry.inspectLog(id, (log) => {
      const runs = position && this.runHistory(id, position, log);
      return projectTimeline(log, runs, leafId, this.toolContent(id));
    });
  }

  history(id: string, leafId?: string | null) {
    return this.projectHistory(id, leafId);
  }

  snapshot(id: string) {
    const active = this.activeRuns.get(id);
    const history = this.projectHistory(id);
    const run = this.info(id);
    return { ...history, ...(active?.activity() ?? { partial: '', records: [] }), ...(run ? { run } : {}) };
  }

  private settlement(id: string, runId: string) {
    const position = this.registry.historyPosition(id);
    if (position) return this.runHistory(id, position)?.settlement(runId);
  }

  result(id: string, runId: string) {
    const run = this.settlement(id, runId);
    if (!run) return;
    const answer = runAnswer(this.registry, run);
    return answer === undefined ? { run } : { run, answer };
  }

  watch(id: string, runId: string, after: number, emit: (event: RunEvent) => void, end?: () => void) {
    const run = this.info(id);
    if (!run || run.id !== runId) throw new DomainError('not_found', 'Run not found');
    // An interrupted run recovered after restart has no volatile cursor.
    if (!Number.isSafeInteger(after) || after < 0 || (after > run.sequence && run.state !== 'interrupted'))
      throw new DomainError('invalid_input', 'Invalid event cursor');
    const snapshot = () => {
      const projection = this.snapshot(id);
      const info = projection.run?.id === runId ? projection.run : run;
      const event: RunEvent = { ...projection, type: 'snapshot', run: info, sequence: info.sequence };
      freezeJson(event);
      emit(event);
    };
    const active = this.activeRuns.get(id);
    if (active) return active.watch(after, emit, snapshot, end);
    if (isRunning(run)) throw new DomainError('unavailable', 'Run replay is unavailable before task launch');
    snapshot();
    return () => {};
  }

  queue(id: string) {
    return this.registry.inspectLog(id, (log) => inboxProjection(log).queue());
  }

  cancelQueue(id: string, itemId?: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    this.assertOpen();
    return new Inbox(this.registry.log(id)).cancel(itemId);
  }

  private async withRunContext<T>(id: string, task: TaskContext, work: (ctx: Context) => Promise<T>) {
    const { signal } = task;
    const key = `session:${id}` as const;
    const scopes = this.ctx.harnessProfileScopes;
    const scope = await scopes.resolve(key, signal);
    signal.throwIfAborted();
    const keyForRun = this.registry.runScope(id);
    if (!keyForRun) throw new DomainError('not_found', 'Conversation not found');
    const active = this.activeRuns.get(id);
    const run = active?.handle.id === task.id ? active : undefined;
    const fiber = tagScope(scope.isolate('harnessRunRecords'), keyForRun).plugin({
      provide: run ? ['harnessRunRecords'] : [],
      apply(ctx) {
        if (!run) return;
        ctx.provide(
          'harnessRunRecords',
          recordPublisher((event) => {
            ctx.fiber.signal.throwIfAborted();
            run.publish(event);
          }),
        );
      },
    });
    try {
      await fiber;
      return await task.runIn(fiber.ctx, async () => {
        for (const { context, callback } of fiber.ctx.events.listeners(
          'runs/setup',
          scopeTarget(fiber.ctx),
        )) {
          await context.fiber.run((signal) => callback(fiber.ctx, id, signal), signal);
        }
        return work(fiber.ctx);
      });
    } finally {
      await fiber.dispose();
    }
  }
}
