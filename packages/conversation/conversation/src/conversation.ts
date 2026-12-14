import { branchEntries, defineProjection } from '@mini-harness/sessions/projection';
import { searchSessions } from './search.ts';
import { eventDelivery, hasEvent, pendingEvents, postEvent, type SessionEvent } from './session-events.ts';
import type { SessionCreation, SessionInitialization } from '@mini-harness/sessions';
import type { ModelOptions, ResolvedModelOptions } from '@mini-harness/llm';
import type { PreparedInput } from './execution-api.ts';
import { attachmentLocation } from '@mini-harness/input/prepare';
import { transcriptSelection } from './model-context.ts';
import type { Context, Plugin } from '@mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type { SessionCommit, SessionHistoryPosition, Sessions } from '@mini-harness/sessions';
import { tagScope, scopeTarget } from '@mini-harness/scopes';
import { terminal, type TaskContext, type TaskEvent, type TaskOptions } from '@mini-harness/tasks';
import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import { isUserRecord, transcriptMessage, transcriptNamespace } from './transcript.ts';
import {
  submissionIdentity,
  prepareInboxSubmission,
  prepareRevision,
  prepareModelOptions,
} from './inputs.ts';
import { assertNoPendingInput, failedSubmission, Inbox, inboxNamespace, inboxProjection } from './inbox.ts';
import {
  isRunning,
  recordPublisher,
  type SessionEvent as ConversationEvent,
  type SessionSnapshot,
  type RunInfo,
  type InputMessage,
} from './shared/stream.ts';
import { ActiveRun, SessionReplay } from './events.ts';
import { toolCall } from './tool-journal.ts';
import { createTimelineProjection } from './history.ts';
import { projectTool, type ToolContentProjection } from './tool-projection.ts';
import { recordRun, runAnswer, runProjection, runNamespace } from './run-records.ts';
import { withExecutionInput } from './execution-input.ts';
import { retryPolicy } from './retry-policy.ts';
import { entryIdPattern } from '@mini-harness/sessions/log-api';
import type { BranchSelectionInput, ConversationPort, RevisionInput, RunSubmission } from './index.ts';

const lanePrefix = 'conversation:';
const interruptReason = new DOMException('Interrupted by a new message', 'AbortError');
const stopReason = new DOMException('Stopped by the user', 'AbortError');

function assertHistoryPointer(value: unknown): asserts value is string | null {
  if (value !== null && (typeof value !== 'string' || !entryIdPattern.test(value)))
    throw new DomainError('invalid_input', 'Invalid history position');
}

function pendingWork(log: SessionLogReader) {
  return {
    inputs: new Set(inboxProjection(log).pending.keys()),
    events: new Set(pendingEvents(log)),
  };
}

const runMessages = defineProjection({
  source: 'branch',
  initial: () => new Map<string, Pick<RunInfo, 'inputEntryId' | 'answerEntryId'>>(),
  apply(runs, entry) {
    const message = transcriptMessage(entry);
    const event = eventDelivery(entry);
    const runId = message?.runId ?? event?.runId;
    if (!runId) return;
    const current = runs.get(runId) ?? { inputEntryId: null };
    if (isUserRecord(message)) current.inputEntryId = entry.id;
    else if (message?.message.role === 'assistant') current.answerEntryId = entry.id;
    else if (event && current.inputEntryId === null) current.inputEntryId = entry.id;
    runs.set(runId, current);
  },
  view: (runs) => runs,
});

class Conversation implements ConversationPort {
  private timeline = createTimelineProjection((id) => this.toolContent(id));
  private readonly replays = new Map<string, SessionReplay>();
  private readonly activeRuns = new Map<string, ActiveRun>();
  private readonly waking = new Set<string>();

  constructor(
    private readonly ctx: Context,
    private readonly registry: Sessions,
  ) {}

  retryPolicy(scope: Context, sessionId: string) {
    return retryPolicy(scope, sessionId, this.ctx.fiber.signal);
  }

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
        this.withTaskContext(id, task, (ctx) =>
          provider.fiber === this.ctx.fiber ? work(ctx, task) : task.runIn(provider, () => work(ctx, task)),
        ),
    );
  }

  runTask<T>(provider: Context, id: string, work: (ctx: Context, task: TaskContext) => Promise<T>) {
    return this.startTask(provider, id, work);
  }

  private launch(id: string) {
    this.registry.assertAvailable(id);
    const log = this.registry.log(id);
    const position = this.registry.historyPosition(id);
    const unfinished = position && this.runHistory(id, position).history.unfinished();
    if (unfinished) {
      const interrupted = this.interruptedRun(log, unfinished);
      recordRun(this.registry, interrupted);
      this.runEnded(interrupted);
    }
    const pending = pendingWork(log);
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
            (event) => this.replay(id).publish(event),
            (input) => strategy.execute(ctx, id, input),
            () => this.inputRestriction(id),
          ),
        );
      },
      policy,
    );
    const result = task.result.finally(() => {
      if (run.writeError) throw run.writeError;
    });
    run = new ActiveRun({ ...task, result }, log, pending);
    void result.catch(() => {});
    try {
      recordRun(this.registry, this.projectRun(id, run));
    } catch (error) {
      task.cancel(error);
      throw error;
    }
    this.activeRuns.set(id, run);
    this.replay(id).publish({ type: 'run', run: this.projectRun(id, run), summary: this.summary(id) });
    this.changed(id);
    return run.handle;
  }

  private projectRun(id: string, run: ActiveRun): RunInfo {
    const { id: taskId, state, createdAt, startedAt, finishedAt, error } = run.handle.snapshot();
    const messages = runMessages(run.log).get(taskId);
    let cancellationReason: RunInfo['cancellationReason'];
    if (state === 'cancelled') {
      if (run.handle.signal.reason === interruptReason) cancellationReason = 'interrupt';
      else if (run.handle.signal.reason === stopReason) cancellationReason = 'stop';
    }
    return {
      id: taskId,
      sessionId: id,
      state,
      createdAt,
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(finishedAt === undefined ? {} : { finishedAt }),
      ...(error === undefined ? {} : { error }),
      inputEntryId: messages?.inputEntryId ?? null,
      ...(messages?.answerEntryId === undefined ? {} : { answerEntryId: messages.answerEntryId }),
      ...(cancellationReason === undefined ? {} : { cancellationReason }),
    };
  }

  private taskChanged(id: string, { type, task }: TaskEvent) {
    const active = this.activeRuns.get(id);
    const run = active?.handle.id === task.id ? active : undefined;
    const ended = terminal(task.state);
    try {
      if (run && type === 'transition') {
        const info = this.projectRun(id, run);
        if (ended) {
          try {
            recordRun(this.registry, info);
          } catch (error) {
            run.writeError = new Error('Run settlement could not be saved', { cause: error });
            this.ctx.logger.error('Could not record run ' + task.id, error);
          }
        }
        if (ended) this.activeRuns.delete(id);
        this.replay(id).publish({
          type: 'run',
          run: ended ? (this.info(id) ?? info) : info,
          summary: this.summary(id),
        });
      } else this.metadataChanged(id);
    } finally {
      if (ended) {
        if (run && !run.writeError) this.runEnded(this.projectRun(id, run));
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

  private runHistory(id: string, position: SessionHistoryPosition) {
    return runProjection.indexed(position, (after) =>
      this.registry.pluginRecords(id, runNamespace, { after }),
    );
  }

  info(id: string) {
    const run = this.activeRuns.get(id);
    if (run) return this.projectRun(id, run);
    if (this.registry.logError(id)) return;
    const position = this.registry.historyPosition(id);
    if (!position) return;
    const runs = this.runHistory(id, position);
    if (!runs) return;
    const latest = runs.latest;
    if (
      latest?.state === 'failed' &&
      (latest.inputEntryId !== null ||
        this.registry.inspectLog(id, (log) => failedSubmission(log, latest.id) !== undefined))
    )
      return { ...latest, retryable: true } as const;
    return latest;
  }

  committed(id: string, { entry, previousLeafId, leafId }: SessionCommit) {
    let inboxChanged = entry.type === 'plugin-record' && entry.namespace === inboxNamespace;
    if (entry.id === leafId) {
      try {
        const message = transcriptMessage(entry);
        if (isUserRecord(message) && message.messageId) inboxChanged = true;
        const commit = this.timeline.entry(this.registry.log(id), entry);
        if (entry.parentId === previousLeafId) {
          const delta = { type: 'branch' as const, leafId, ...commit, ...this.status(id) };
          this.replay(id).publish(delta);
        } else this.publishSnapshot(id);
      } catch (error) {
        this.ctx.logger.error('Could not process conversation commit ' + entry.id, error);
        this.publishSnapshot(id);
      }
    }
    if (entry.type === 'branch-selection') this.publishSnapshot(id);
    if (inboxChanged) {
      this.replay(id).publish({ type: 'inputs', ...this.inputViews(id), ...this.status(id) });
    } else if (entry.id !== leafId && entry.type !== 'branch-selection') this.metadataChanged(id);
  }

  settlements(id: string) {
    const position = this.registry.historyPosition(id);
    return (
      (position &&
        this.runHistory(id, position)
          .history.settlements()
          .map(({ data }) => data)) ??
      []
    );
  }

  async remove(id: string) {
    await this.ctx.harnessTasks.removeOwner(lanePrefix + id);
    this.replays.get(id)?.close();
    this.replays.delete(id);
  }

  dispose() {
    for (const replay of this.replays.values()) replay.close();
    this.replays.clear();
  }

  private replay(id: string) {
    let replay = this.replays.get(id);
    if (replay) this.replays.delete(id);
    else replay = new SessionReplay();
    this.replays.set(id, replay);
    this.trimReplays(id);
    return replay;
  }

  private trimReplays(retainId?: string) {
    for (const [id, replay] of this.replays) {
      if (this.replays.size <= 32) break;
      if (id !== retainId && !replay.watched && !this.laneTask(id) && !this.activeRuns.has(id))
        this.replays.delete(id);
    }
  }

  private publishSnapshot(id: string) {
    this.replay(id).publish({ ...this.snapshot(id), type: 'snapshot' });
  }

  projectionChanged() {
    this.timeline = createTimelineProjection((id) => this.toolContent(id));
    for (const [id, replay] of [...this.replays]) {
      if (!replay.watched || !this.registry.get(id) || this.registry.logError(id)) continue;
      this.publishSnapshot(id);
    }
  }

  metadataChanged(id: string) {
    if (this.registry.get(id)) this.replay(id).publish({ type: 'summary', ...this.status(id) });
  }

  private status(id: string) {
    const run = this.info(id);
    return { summary: this.summary(id), ...(run ? { run } : {}) };
  }

  search(query: string, signal: AbortSignal) {
    return searchSessions(this.registry, query, signal);
  }

  summary(id: string) {
    const record = this.registry.get(id);
    if (!record) throw new DomainError('not_found', 'Conversation not found');
    const info = this.info(id);
    const modified = this.registry.modifiedAt(record);
    const run = info && {
      id: info.id,
      state: info.state,
      createdAt: info.createdAt,
      ...(info.finishedAt === undefined ? {} : { finishedAt: info.finishedAt }),
      ...(info.error === undefined ? {} : { error: info.error }),
    };
    const lastRun = run?.finishedAt ?? run?.createdAt;
    const active = this.laneTask(id)?.snapshot();
    const task =
      active && !terminal(active.state)
        ? {
            id: active.id,
            state: active.state,
            createdAt: active.createdAt,
            cancellationRequested: active.cancellationRequested,
          }
        : undefined;
    const scope = scopeTarget(this.ctx, this.registry.runScope(id));
    const logError = this.registry.logError(id);
    return {
      ...record,
      updatedAt: lastRun && lastRun > modified ? lastRun : modified,
      waitingForUser: scope.bail(scope, 'conversation/waiting-for-user', id) === true,
      ...(logError === undefined ? {} : { logError }),
      ...(run === undefined ? {} : { run }),
      ...(task === undefined ? {} : { task }),
    };
  }

  summaries(ids: readonly string[] = []) {
    const records = ids.length
      ? [...new Set(ids)].flatMap((id) => this.registry.get(id) ?? [])
      : this.registry.list();
    return records.map(({ id }) => this.summary(id));
  }

  branches(id: string) {
    this.registry.assertAvailable(id);
    return this.registry.inspectLog(id, (log) => ({ leafId: log.leafId, heads: log.heads() }));
  }

  async create(input: Omit<RunSubmission, 'target'> & Pick<SessionCreation, 'workspaceId' | 'options'>) {
    const { workspaceId, options, ...message } = input;
    const origin = message.origin ?? { source: 'user' as const };
    const scope = workspaceId ? this.ctx.harnessProfileScopes.context(`workspace:${workspaceId}`) : this.ctx;
    const mode = message.mode ?? this.ctx.bail(scope, 'runs/default-message-mode') ?? 'interrupt';
    this.assertOpen();
    const submission = { ...message, origin, mode };
    const prepared = prepareInboxSubmission(submission, mode, submissionIdentity(submission));
    const session = await this.registry.createInitialized(
      {
        ...(workspaceId === undefined ? {} : { workspaceId }),
        ...(options === undefined ? {} : { options }),
      },
      {
        key: 'conversation:' + prepared.messageId,
        validate: (session) => {
          const scope = session.workspaceId
            ? this.ctx.harnessProfileScopes.context(`workspace:${session.workspaceId}`)
            : this.ctx;
          if (origin.source === 'user') this.validateInput(scope, prepared.record.data.item);
        },
        records: [prepared.record],
        attachments: prepared.attachments,
      },
    );
    this.wake(session.id);
    return { session: this.summary(session.id), messageId: prepared.messageId };
  }

  private validateInput(scope: Context, input: PreparedInput, previous?: ResolvedModelOptions) {
    const reason = scope.get('harnessRunExecution')?.validateInput?.(scope, input, previous);
    if (reason) throw new DomainError('invalid_input', reason);
  }

  prepare(
    input: Omit<RunSubmission, 'target'> & { mode: NonNullable<RunSubmission['mode']> },
  ): Pick<SessionInitialization, 'records' | 'attachments'> {
    this.assertOpen();
    const identity = submissionIdentity(input);
    if (input.mode === undefined) throw new DomainError('invalid_input', 'Invalid message mode');
    const { record, attachments } = prepareInboxSubmission(input, input.mode, identity);
    return { records: [record], attachments };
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
    const identity = submissionIdentity(input);
    const { origin, messageId } = identity;
    const log = this.registry.log(id);
    const inbox = new Inbox(log);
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
    const prepared = prepareInboxSubmission(input, mode, identity);
    if (origin.source === 'user')
      this.validateInput(
        this.ctx.harnessProfileScopes.context(`session:${id}`),
        prepared.record.data.item,
        transcriptSelection(log),
      );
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
    return hasEvent(this.registry, id, event);
  }

  stop(id: string, taskId: string) {
    const current = this.laneTask(id);
    if (current?.id !== taskId || current.signal.aborted || terminal(current.snapshot().state)) return false;
    this.assertOpen();
    if (this.currentRun(id)?.id !== taskId) return current.cancel(stopReason);
    let cancelled: boolean;
    try {
      const inbox = new Inbox(this.registry.log(id));
      inbox.pause();
      inbox.cancelSteering();
    } finally {
      cancelled = current.cancel(stopReason);
    }
    return cancelled;
  }

  wake(id: string, previous?: ActiveRun['pending']): ReturnType<ConversationPort['wake']> {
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
        if (
          !inbox.paused &&
          pending.some(({ id, mode }) => mode === 'interrupt' && !run.pending.inputs.has(id))
        )
          run.handle.cancel(interruptReason);
        return run.handle;
      }
      const work = pendingWork(log);
      if (inbox.paused || (!work.inputs.size && !work.events.size)) return;
      // Retry only when the previous executor advanced pending work or new work arrived.
      if (
        previous &&
        work.inputs.size === previous.inputs.size &&
        work.events.size === previous.events.size &&
        [...work.inputs].every((id) => previous.inputs.has(id)) &&
        [...work.events].every((id) => previous.events.has(id))
      )
        return;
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
        if (!position) continue;
        const inbox = inboxProjection.indexed(position, (after) =>
          [
            ...this.registry.pluginRecords(id, inboxNamespace, { after }),
            ...this.registry.pluginRecords(id, transcriptNamespace, { after }),
          ].sort((left, right) => left.seq - right.seq),
        );
        const unfinished = this.runHistory(id, position).history.unfinished();
        if (unfinished) {
          const interrupted = this.registry.inspectLog(id, (log) => this.interruptedRun(log, unfinished));
          recordRun(this.registry, interrupted);
          this.runEnded(interrupted);
        }
        if (
          !inbox.paused &&
          (inbox.pending.size > 0 ||
            (hasEvent(this.registry, id) &&
              this.registry.inspectLog(id, (log) => pendingEvents(log).length > 0)))
        )
          this.wake(id);
      } catch (error) {
        this.ctx.logger.error('Could not recover conversation ' + id, error);
      }
    }
  }

  private interruptedRun(log: SessionLogReader, run: RunInfo): RunInfo {
    const messages = runMessages(log).get(run.id);
    return {
      ...run,
      ...messages,
      inputEntryId: messages?.inputEntryId ?? run.inputEntryId,
      state: 'interrupted',
      finishedAt: new Date().toISOString(),
      error: 'Run interrupted before settlement was recorded',
    };
  }

  revise(id: string, input: RevisionInput) {
    this.assertOpen();
    this.registry.assertAvailable(id);
    const log = this.registry.log(id);
    if (input.messageId && new Inbox(log).has(input.messageId)) return input.messageId;
    this.assertInputAllowed(id);
    assertHistoryPointer(input.expectedLeafId);
    assertNoPendingInput(log);
    if (input.expectedLeafId !== null && !branchEntries(log).has(input.expectedLeafId))
      throw new DomainError('conflict', 'Conversation branch changed; refresh before editing');
    if (!this.currentRun(id)) this.assertIdle(id);
    if (this.waking.has(id)) throw new DomainError('conflict', 'Conversation operation is in progress');
    const prepared = prepareRevision(log, input);
    this.validateInput(
      this.ctx.harnessProfileScopes.context(`session:${id}`),
      prepared.record.data.item,
      transcriptSelection(log, prepared.record.data.item.revision!.parentId),
    );
    this.registry.storeAttachments(id, prepared.attachments);
    log.append(prepared.record);
    this.wake(id);
    return prepared.messageId;
  }

  selectBranch(id: string, { leafId, expectedLeafId }: BranchSelectionInput) {
    assertHistoryPointer(leafId);
    this.assertIdle(id);
    assertHistoryPointer(expectedLeafId);
    this.registry.inspectLog(id, (log) => {
      assertNoPendingInput(log);
      if (log.leafId !== expectedLeafId)
        throw new DomainError(
          'conflict',
          'Conversation changed; refresh before editing or selecting history',
        );
      branchEntries(log, leafId);
    });
    if (leafId !== expectedLeafId) this.registry.log(id).select(leafId, expectedLeafId);
  }

  toolCallParent(id: string, runId: string, callId: string) {
    if (this.currentRun(id)?.id !== runId)
      throw new DomainError('not_found', 'Tool call not found in active conversation history');
    return this.registry.inspectLog(id, (log) => {
      const call = toolCall(log, runId, callId);
      if (call) return call.parentId;
      throw new DomainError('not_found', 'Tool call not found in active conversation history');
    });
  }

  retry(id: string, runId: string, expectedLeafId: string | null, requested: ModelOptions = {}) {
    this.assertIdle(id);
    const options = prepareModelOptions(requested);
    this.assertInputAllowed(id);
    const log = this.registry.log(id);
    if (log.leafId !== expectedLeafId)
      throw new DomainError('conflict', 'Conversation changed; refresh before retrying');
    const run = this.info(id);
    if (run?.id !== runId || run.state !== 'failed')
      throw new DomainError('conflict', 'This run is no longer the failed conversation run');
    if (run.inputEntryId === null) {
      const input = failedSubmission(log, runId);
      if (!input) throw new DomainError('conflict', 'No failed delivery to retry');
      this.validateInput(
        this.ctx.harnessProfileScopes.context(`session:${id}`),
        { ...input, ...options },
        transcriptSelection(log, input.revision ? input.revision.parentId : log.leafId),
      );
      const missing = input.original.attachments.filter(
        ({ id: contentId }) => !this.registry.readAttachment(id, contentId),
      );
      if (missing.length)
        throw new DomainError(
          'invalid_input',
          'Original uploads are unavailable: ' + missing.map(({ name }) => name).join(', '),
        );
      new Inbox(log).retry(input.id, options);
      this.wake(id);
      return;
    }
    this.validateInput(
      this.ctx.harnessProfileScopes.context(`session:${id}`),
      {
        ...options,
        text: 'Continue.',
        images: [],
        original: { userText: 'Continue.', attachments: [] },
        origin: { source: 'user' },
      },
      transcriptSelection(log),
    );
    new Inbox(log).resume();
    this.postEvent(id, {
      namespace: 'conversation',
      key: 'retry:' + runId,
      title: 'Retry',
      text: 'Continue.',
      ...options,
    });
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

  history(id: string, leafId?: string | null) {
    this.registry.assertAvailable(id);
    const position = this.registry.historyPosition(id);
    return this.registry.inspectLog(id, (log) => {
      const runs = position && this.runHistory(id, position);
      return this.timeline.history(log, runs?.history, leafId);
    });
  }

  private inputViews(id: string) {
    return this.registry.inspectLog(id, (log) => {
      const state = inboxProjection(log);
      const queue = state.queue();
      const inputs: InputMessage[] = queue
        .filter((item) => item.mode === 'steer')
        .map((item) => ({
          type: 'input',
          id: item.id,
          text: item.text,
          attachments: item.attachments,
          origin: item.origin,
          state: item.state,
          timestamp: state.accepted.get(item.id)!.timestamp,
          ...(item.reason === undefined ? {} : { reason: item.reason }),
        }));
      return { inputs, queue: queue.filter((item) => item.mode !== 'steer') };
    });
  }

  snapshot(id: string): SessionSnapshot {
    const history = this.history(id);
    const run = this.info(id);
    const { inputs, queue } = this.inputViews(id);
    const replay = this.replay(id);
    return {
      ...history,
      timeline: [...history.timeline, ...inputs],
      queue,
      ...replay.activity(),
      ...(run ? { run } : {}),
      epoch: replay.epoch,
      sequence: replay.sequence,
      summary: this.summary(id),
    };
  }

  result(id: string, runId: string) {
    const position = this.registry.historyPosition(id);
    const run = position && this.runHistory(id, position).history.settlement(runId);
    if (!run) return;
    const answer = runAnswer(this.registry, run);
    return answer === undefined ? { run } : { run, answer };
  }

  watch(
    id: string,
    after: number,
    epoch: string | undefined,
    emit: (event: ConversationEvent) => void,
    end = () => {},
  ) {
    this.registry.assertAvailable(id);
    if (!Number.isSafeInteger(after) || after < 0)
      throw new DomainError('invalid_input', 'Invalid event cursor');
    const detach = this.replay(id).watch(
      after,
      epoch,
      emit,
      () => ({ ...this.snapshot(id), type: 'snapshot' }),
      end,
    );
    return () => {
      detach();
      this.trimReplays();
    };
  }

  cancelQueue(id: string, itemId?: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    this.assertOpen();
    new Inbox(this.registry.log(id)).cancel(itemId);
    return this.inputViews(id).queue;
  }

  private async withTaskContext<T>(id: string, task: TaskContext, work: (ctx: Context) => Promise<T>) {
    const { signal } = task;
    const key = `session:${id}` as const;
    const scopes = this.ctx.harnessProfileScopes;
    const scope = await scopes.resolve(key, signal);
    signal.throwIfAborted();
    const keyForRun = this.registry.runScope(id);
    if (!keyForRun) throw new DomainError('not_found', 'Conversation not found');
    const fiber = tagScope(scope.isolate('harnessTaskRecords'), keyForRun).plugin({
      provide: ['harnessTaskRecords'],
      apply: (ctx) => {
        ctx.provide(
          'harnessTaskRecords',
          recordPublisher((event) => {
            ctx.fiber.signal.throwIfAborted();
            if (this.laneTask(id)?.id !== task.id) throw new Error('Session task has settled');
            this.replay(id).publish(event);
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

export default {
  inject: ['harnessProfileScopes', 'harnessSessions', 'harnessTasks'],
  provide: ['harnessConversation'],
  apply(ctx) {
    const catalog = ctx.harnessSessions;
    const execution = new Conversation(ctx, catalog);
    ctx.provide('harnessConversation', execution);
    ctx.effect(() => () => execution.dispose());
    ctx.on('conversation/waiting-for-user-changed', (id) => execution.metadataChanged(id));
    ctx.on('harness/start', () => execution.recover());
    ctx.on('profile/committed', () => execution.projectionChanged());
    ctx.on(
      'runs/prepare-request',
      (request, { sessionId }) => {
        const directory = catalog.attachmentDirectory(sessionId);
        if (!directory) return;
        return {
          ...request,
          systemPrompt: [request.systemPrompt, attachmentLocation(directory)].filter(Boolean).join('\n\n'),
        };
      },
      { prepend: true },
    );
    ctx.on('conversation/input-restriction-changed', (id) => queueMicrotask(() => execution.wake(id)));
    ctx.on('session/display-group', (id, record) => {
      if (record.type === 'plugin-record' && record.namespace !== transcriptNamespace)
        return execution.currentRun(id)?.id;
    });
    ctx.effect(() =>
      catalog.registerResources({
        busy: (id) => execution.busy(id),
        async drain(ids) {
          await Promise.all(ids.map((id) => execution.remove(id)));
        },
      }),
    );
    ctx.on(
      'session/changed',
      ({ id, commit }) => {
        if (commit) execution.committed(id, commit);
        else execution.metadataChanged(id);
      },
      { prepend: true },
    );
  },
} satisfies Plugin.Object;
