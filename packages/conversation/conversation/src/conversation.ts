import type { LogRecord } from '@mini-harness/sessions/log-api';
import { Check } from 'typebox/value';
import { SubmissionTarget } from './shared/wire.ts';
import { branchEntry } from '@mini-harness/sessions/projection';
import { hasEvent, pendingEvents, postEvent, type SessionEvent } from './session-events.ts';
import type { SessionCreation } from '@mini-harness/sessions';
import type { ModelOptions, ResolvedModelOptions } from '@mini-harness/llm';
import type { PreparedInput } from './execution-api.ts';
import { FiberState, Service, type Context, type Plugin } from '@mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type {
  SessionCommit,
  SessionRead,
  SessionIndex,
  IndexedSession,
  Sessions,
} from '@mini-harness/sessions';
import { tagScope, scopeTarget } from '@mini-harness/scopes';
import {
  terminal,
  type TaskContext,
  type TaskEvent,
  type TaskOptions,
  type TaskSnapshot,
} from '@mini-harness/tasks';
import type { RecordPublisher } from '@mini-harness/sessions/display-record';
import type { SessionLogReader, SessionLogPort } from '@mini-harness/sessions/log-api';
import { toolCall, transcriptMessage, transcriptNamespace, transcriptSelection } from './transcript.ts';
import {
  submissionIdentity,
  prepareInboxSubmission,
  prepareRevision,
  prepareModelOptions,
} from './inputs.ts';
import {
  assertNoPendingInput,
  failedSubmission,
  Inbox,
  inboxNamespace,
  inboxProjection,
  recoverInbox,
  replayedSubmission,
} from './inbox.ts';
import {
  isRunning,
  type SessionEvent as ConversationEvent,
  type SessionSnapshot,
  type RunInfo,
} from './shared/stream.ts';
import { ActiveRun, SessionReplay, recordOwner } from './events.ts';
import { createTimelineProjection } from './history.ts';
import { presentTool } from './execution-events.ts';
import { recordRun, runAnswer, runProjection, runNamespace, runMessages } from './run-records.ts';
import { withExecutionInput } from './execution-input.ts';
import { entryIdPattern } from '@mini-harness/sessions/log-api';
import type { BranchSelectionInput, ConversationPort, RevisionInput, RunSubmission } from './index.ts';

const lanePrefix = 'conversation:';
const interruptReason = new DOMException('Interrupted by a new message', 'AbortError');
const stopReason = new DOMException('Stopped by the user', 'AbortError');

function assertHistoryPointer(value: unknown): asserts value is string | null {
  if (value !== null && (typeof value !== 'string' || !entryIdPattern.test(value)))
    throw new DomainError('invalid_input', 'Invalid history position');
}

function pendingWork(log: SessionLogReader, inbox = inboxProjection(log)) {
  return {
    inputs: new Set(inbox.pending.keys()),
    events: new Set(pendingEvents(log)),
  };
}

class Conversation implements ConversationPort {
  private timeline = createTimelineProjection((source, activity) =>
    presentTool(this.ctx, this.registry.runScope(source.sessionId), source, activity),
  );
  private readonly replays = new Map<string, SessionReplay>();
  private readonly activeRuns = new Map<string, ActiveRun>();
  private readonly waking = new Set<string>();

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
    id: string,
    work: (ctx: Context, task: TaskContext) => Promise<T>,
    options?: Pick<TaskOptions, 'pool' | 'signal'>,
  ) {
    this.assertIdle(id);
    const lane = lanePrefix + id;
    return this.ctx.harnessTasks.start(
      {
        owner: lane,
        lane,
        ...options,
        onEvent: (event) => this.taskChanged(id, event),
      },
      (task) => this.withTaskContext(id, task, (ctx) => work(ctx, task)),
    );
  }

  records(id: string): RecordPublisher {
    const task = this.laneTask(id);
    if (!task || terminal(task.snapshot().state)) throw new Error('No active conversation task');
    return this.replay(id).records(recordOwner(Service.caller(this)), Service.callerSignal(this), task);
  }

  runTask<T>(id: string, work: (ctx: Context, task: TaskContext) => Promise<T>) {
    const caller = Service.caller(this);
    return this.startTask(id, (ctx, task) => task.runIn(caller.fiber, () => work(ctx, task)), {
      signal: Service.callerSignal(this),
    });
  }

  private launch(id: string, log: SessionLogPort, pending: ActiveRun['pending']) {
    if (this.recoverRun(log)) pending = pendingWork(log);
    const policy = this.ctx.harnessProfileScopes.context(`session:${id}`).bail('runs/policy', id);
    let run: ActiveRun;
    const task = this.startTask(
      id,
      async (ctx, task) => {
        const dependency = ctx.inject(['harnessRunExecution'], () => {});
        try {
          const fiber = await dependency;
          if (fiber.state !== FiberState.ACTIVE)
            throw new DomainError('unavailable', 'No conversation execution strategy is available');
          const strategy = fiber.ctx.harnessRunExecution;
          return await task.runIn(fiber, () =>
            withExecutionInput(
              ctx,
              log,
              task,
              this.replay(id),
              (input) => strategy.execute(ctx, id, input),
              () => this.inputRestriction(id),
            ),
          );
        } finally {
          await dependency.dispose();
        }
      },
      policy,
    );
    const result = task.result.finally(() => {
      if (run.writeError) throw run.writeError;
    });
    run = new ActiveRun({ ...task, result }, log, pending);
    void result.catch(() => {});
    const snapshot = task.snapshot();
    let info: RunInfo;
    try {
      info = this.projectRun(run, snapshot);
      recordRun(this.registry, info);
    } catch (error) {
      task.cancel(error);
      throw error;
    }
    this.activeRuns.set(id, run);
    this.replay(id).publish({ type: 'run', ...this.status(id, info, snapshot), run: info });
    this.changed(id);
    return run.handle;
  }

  private projectRun(run: ActiveRun, snapshot: TaskSnapshot): RunInfo {
    const { owner: _owner, lane: _lane, cancellationRequested: _requested, ...task } = snapshot;
    const info: RunInfo = {
      ...task,
      sessionId: run.log.sessionId,
      inputEntryId: null,
      ...runMessages(run.log).get(task.id),
    };
    if (task.state === 'cancelled') {
      if (run.handle.signal.reason === interruptReason) info.cancellationReason = 'interrupt';
      if (run.handle.signal.reason === stopReason) info.cancellationReason = 'stop';
    }
    return info;
  }

  private taskChanged(id: string, { type, task }: TaskEvent) {
    const active = this.activeRuns.get(id);
    const run = active?.handle.id === task.id ? active : undefined;
    const ended = terminal(task.state);
    let info: RunInfo | undefined;
    try {
      if (run && type === 'transition') {
        info = this.projectRun(run, task);
        if (ended) {
          try {
            recordRun(this.registry, info);
          } catch (error) {
            run.writeError = new Error('Run settlement could not be saved', { cause: error });
            this.ctx.logger.error('Could not record run ' + task.id, error);
          }
          this.activeRuns.delete(id);
        }
        const status = this.status(id, ended ? undefined : info, task);
        this.replay(id).publish({ type: 'run', ...status, run: status.run ?? info });
      } else if (this.registry.get(id)) {
        const current = run && this.projectRun(run, task);
        this.replay(id).publish({ type: 'summary', ...this.status(id, current, task) });
      }
    } finally {
      if (ended) {
        if (info && !run?.writeError) this.runEnded(info);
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

  private runHistory(index: SessionIndex) {
    return runProjection.indexed(index.position, (after) => index.records(runNamespace, { after }));
  }

  private latest({ record: { id }, index }: SessionRead) {
    const run = this.activeRuns.get(id);
    if (run) return this.projectRun(run, run.handle.snapshot());
    if (!index) return;
    const { history, branch } = this.runHistory(index);
    const latest = history.latest(branch);
    if (
      (latest?.state === 'failed' || latest?.state === 'interrupted') &&
      (latest.inputEntryId !== null || failedSubmission(index.history(), latest.id) !== undefined)
    )
      return { ...latest, retryable: true } as const;
    return latest;
  }

  info(id: string) {
    return this.registry.project([id], (read) => this.latest(read))[0];
  }

  committed(id: string, { entry, previousLeafId, leafId }: SessionCommit) {
    if (entry.type === 'branch-selection') return this.publishSnapshot(id);
    const inboxChanged = entry.type === 'plugin-record' && entry.namespace === inboxNamespace;
    if (entry.id === leafId) {
      if (entry.parentId !== previousLeafId) return this.publishSnapshot(id);
      try {
        const commit = this.timeline.entry(this.registry.log(id), entry);
        const inputs = transcriptMessage(entry)?.messageId ? { inputs: this.inputs(id) } : {};
        this.replay(id).publish({ type: 'branch', leafId, ...commit, ...inputs, ...this.status(id) });
      } catch (error) {
        this.ctx.logger.error('Could not process conversation commit ' + entry.id, error);
        this.publishSnapshot(id);
      }
    } else if (inboxChanged) {
      this.replay(id).publish({ type: 'inputs', inputs: this.inputs(id), ...this.status(id) });
    } else this.metadataChanged(id);
  }

  private settled(index: SessionIndex | undefined) {
    return index
      ? this.runHistory(index)
          .history.settlements()
          .map(({ data }) => data)
      : [];
  }

  settlements(id: string) {
    return this.registry.project([id], ({ index }) => this.settled(index))[0] ?? [];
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
    this.timeline = createTimelineProjection((source, activity) =>
      presentTool(this.ctx, this.registry.runScope(source.sessionId), source, activity),
    );
    for (const [id, replay] of [...this.replays]) {
      if (!replay.watched || !this.registry.get(id) || this.registry.logError(id)) continue;
      this.publishSnapshot(id);
    }
  }

  metadataChanged(id: string) {
    const [status] = this.registry.project([id], (read) => this.projectStatus(read));
    if (status) this.replay(id).publish({ type: 'summary', ...status });
  }

  private status(id: string, info?: RunInfo, active?: TaskSnapshot) {
    const [status] = this.registry.project([id], (read) => this.projectStatus(read, info, active));
    if (!status) throw new DomainError('not_found', 'Conversation not found');
    return status;
  }

  private projectStatus(
    read: SessionRead,
    info = this.latest(read),
    active = this.laneTask(read.record.id)?.snapshot(),
  ) {
    const { record, modifiedAt: modified, error: logError, index } = read;
    const run = info && {
      id: info.id,
      state: info.state,
      createdAt: info.createdAt,
      ...(info.finishedAt === undefined ? {} : { finishedAt: info.finishedAt }),
      ...(info.error === undefined ? {} : { error: info.error }),
    };
    const lastRun = run?.finishedAt ?? run?.createdAt;
    const task =
      active && !terminal(active.state)
        ? {
            id: active.id,
            state: active.state,
            createdAt: active.createdAt,
            cancellationRequested: active.cancellationRequested,
          }
        : undefined;
    const scope = scopeTarget(this.ctx, read.scope);
    return {
      summary: {
        ...record,
        updatedAt: lastRun && lastRun > modified ? lastRun : modified,
        waitingForUser:
          scope.bail(scope, 'conversation/waiting-for-user', record.id, index, () => this.settled(index)) ===
          true,
        ...(logError === undefined ? {} : { logError }),
        ...(run === undefined ? {} : { run }),
        ...(task === undefined ? {} : { task }),
      },
      ...(info === undefined ? {} : { run: info }),
    };
  }

  summaries(ids?: readonly string[]) {
    return this.registry.project(ids, (read) => this.projectStatus(read).summary);
  }

  summary(id: string) {
    return this.status(id).summary;
  }

  async create(input: Omit<RunSubmission, 'target'> & Pick<SessionCreation, 'workspaceId' | 'options'>) {
    const { workspaceId, options, ...message } = input;
    const origin = message.origin ?? { source: 'user' as const };
    const scope = workspaceId ? this.ctx.harnessProfileScopes.context(`workspace:${workspaceId}`) : this.ctx;
    const mode = message.mode ?? this.ctx.bail(scope, 'runs/default-message-mode') ?? 'interrupt';
    this.assertOpen();
    const submission = { ...message, origin, mode };
    const identity = submissionIdentity(submission);
    const session = await this.registry.create(
      {
        ...(workspaceId === undefined ? {} : { workspaceId }),
        ...(options === undefined ? {} : { options }),
      },
      {
        key: 'conversation:' + identity.messageId,
        prepare: (session) => {
          const record = prepareInboxSubmission(submission, mode, identity);
          const scope = session.workspaceId
            ? this.ctx.harnessProfileScopes.context(`workspace:${session.workspaceId}`)
            : this.ctx;
          if (origin.source === 'user') this.validateInput(scope, record.data.item);
          return [record];
        },
      },
    );
    if (submission.fingerprint !== undefined)
      this.registry.inspectLog(session.id, (log) =>
        replayedSubmission(log, identity.messageId, submission.fingerprint),
      );
    this.wake(session.id);
    return { session: this.summary(session.id), messageId: identity.messageId };
  }

  private validateInput(
    scope: Context,
    input: PreparedInput | SessionEvent,
    previous?: ResolvedModelOptions,
  ) {
    const reason = scope.get('harnessRunExecution')?.validateInput?.(scope, input, previous);
    if (reason) throw new DomainError('invalid_input', reason);
  }

  prepare(
    input: Omit<RunSubmission, 'target'> & { mode: NonNullable<RunSubmission['mode']> },
  ): readonly LogRecord[] {
    this.assertOpen();
    const identity = submissionIdentity(input);
    if (input.mode === undefined) throw new DomainError('invalid_input', 'Invalid message mode');
    return [prepareInboxSubmission(input, input.mode, identity)];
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
    if (replayedSubmission(log, messageId, input.fingerprint)) return messageId;
    const inbox = new Inbox(log);
    const followup = origin.source === 'plugin' && origin.taskId;
    if (followup) {
      this.assertIdle(id);
      assertNoPendingInput(log);
      const { run, waitingForUser } = this.summary(id);
      if (run?.id !== followup || inbox.paused || waitingForUser || pendingEvents(log).length)
        throw new DomainError('conflict', 'Conversation is no longer available for follow-up');
    }
    if (followup || origin.source === 'user') this.assertInputAllowed(id);
    const target = input.target;
    if (target !== undefined) {
      if (!Check(SubmissionTarget, target)) throw new DomainError('invalid_input', 'Invalid input target');
      if ('leafId' in target) {
        assertHistoryPointer(target.leafId);
        if (log.leafId !== target.leafId)
          throw new DomainError('conflict', 'Conversation changed; refresh before sending');
      } else {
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
    return this.enqueue(log, prepareInboxSubmission(input, mode, identity));
  }

  private enqueue(log: SessionLogPort, record: ReturnType<typeof prepareInboxSubmission>) {
    const { sessionId: id } = log;
    const { item } = record.data;
    if (item.origin.source === 'user' || (item.origin.source === 'plugin' && item.origin.taskId))
      this.validateInput(
        this.ctx.harnessProfileScopes.context(`session:${id}`),
        item,
        transcriptSelection(log, item.revision ? item.revision.parentId : log.leafId),
      );
    log.append(record);
    this.wake(id);
    return item.id;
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
    if (current?.id !== taskId || terminal(current.snapshot().state)) return false;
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
      const inbox = inboxProjection(log);
      if (run) {
        if (
          !inbox.paused &&
          [...inbox.pending.values()].some(
            ({ id, mode }) => mode === 'interrupt' && !run.pending.inputs.has(id),
          )
        )
          run.handle.cancel(interruptReason);
        return run.handle;
      }
      if (inbox.paused) return;
      const work = pendingWork(log, inbox);
      if (!work.inputs.size && !work.events.size) return;
      // Retry only when the previous executor advanced pending work or new work arrived.
      if (
        previous &&
        work.inputs.size === previous.inputs.size &&
        work.events.size === previous.events.size &&
        [...work.inputs].every((id) => previous.inputs.has(id)) &&
        [...work.events].every((id) => previous.events.has(id))
      )
        return;
      return this.launch(id, log, work);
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
      if (this.laneTask(id)) continue;
      try {
        const [state] = this.registry.project(
          [id],
          ({ index }) =>
            index && {
              inbox: recoverInbox(this.registry, id, index),
              unfinished: this.runHistory(index).history.unfinished(),
            },
        );
        if (!state) continue;
        const { inbox, unfinished } = state;
        // Indexes identify candidates only. A peer may settle before we obtain the writer.
        if (unfinished) this.recoverRun(this.registry.log(id));
        if (
          !inbox.paused &&
          (inbox.pending.size > 0 ||
            (hasEvent(this.registry, id) &&
              this.registry.inspectLog(id, (log) => pendingEvents(log).length > 0)))
        )
          this.wake(id);
      } catch (error) {
        if (error instanceof DomainError && error.code === 'conflict') continue;
        this.ctx.logger.error('Could not recover conversation ' + id, error);
      }
    }
  }

  private recoverRun(log: SessionLogPort) {
    const run = runProjection(log).history.unfinished();
    if (!run) return;
    const interrupted: RunInfo = {
      ...run,
      ...runMessages(log).get(run.id),
      state: 'interrupted',
      finishedAt: new Date().toISOString(),
      error: 'Run interrupted before settlement was recorded',
    };
    recordRun(this.registry, interrupted);
    this.runEnded(interrupted);
    return true;
  }

  revise(id: string, input: RevisionInput) {
    this.assertOpen();
    this.registry.assertAvailable(id);
    const log = this.registry.log(id);
    if (input.messageId && replayedSubmission(log, input.messageId, input.fingerprint))
      return input.messageId;
    this.assertInputAllowed(id);
    assertHistoryPointer(input.expectedLeafId);
    assertNoPendingInput(log);
    if (input.expectedLeafId !== null && !branchEntry(log, input.expectedLeafId))
      throw new DomainError('conflict', 'Conversation branch changed; refresh before editing');
    if (!this.currentRun(id)) this.assertIdle(id);
    if (this.waking.has(id)) throw new DomainError('conflict', 'Conversation operation is in progress');
    return this.enqueue(log, prepareRevision(log, input));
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
      if (leafId !== null && !branchEntry(log, leafId, leafId))
        throw new DomainError('invalid_input', 'Unknown session branch');
    });
    if (leafId !== expectedLeafId) this.registry.log(id).select(leafId, expectedLeafId);
  }

  toolCallParent(id: string, runId: string, callId: string) {
    if (this.currentRun(id)?.id !== runId)
      throw new DomainError('not_found', 'Tool call not found in active conversation history');
    return this.registry.inspectLog(id, (log) => {
      const call = toolCall(log, runId, callId);
      if (call) return call.entry.parentId;
      throw new DomainError('not_found', 'Tool call not found in active conversation history');
    });
  }

  retry(
    id: string,
    runId: string,
    expectedLeafId: string | null,
    requested: ModelOptions & Pick<RunSubmission, 'message' | 'origin'>,
  ) {
    this.assertIdle(id);
    this.assertInputAllowed(id);
    const log = this.registry.log(id);
    if (log.leafId !== expectedLeafId)
      throw new DomainError('conflict', 'Conversation changed; refresh before retrying');
    const run = this.info(id);
    if (run?.id !== runId || (run.state !== 'failed' && run.state !== 'interrupted'))
      throw new DomainError('conflict', 'This run is no longer the failed conversation run');
    if (requested.origin?.source !== 'user') {
      if (run.inputEntryId === null)
        throw new DomainError('conflict', 'Only the user may resubmit an undelivered input');
      this.send(id, { ...requested, origin: { ...requested.origin, source: 'plugin', taskId: runId } });
      return;
    }
    const options = prepareModelOptions(requested);
    const scope = this.ctx.harnessProfileScopes.context(`session:${id}`);
    if (run.inputEntryId === null) {
      const input = failedSubmission(log, runId);
      if (!input) throw new DomainError('conflict', 'No failed delivery to retry');
      this.validateInput(
        scope,
        { ...input, ...options },
        transcriptSelection(log, input.revision ? input.revision.parentId : log.leafId),
      );
      new Inbox(log).retry(input.id, options);
      this.wake(id);
      return;
    }
    const event: SessionEvent = {
      namespace: 'conversation',
      key: 'retry:' + runId,
      title: 'Retry',
      text: requested.message,
      ...options,
    };
    this.validateInput(scope, event, transcriptSelection(log));
    new Inbox(log).resume();
    this.postEvent(id, event);
  }

  private readHistory<T extends object>(id: string, project: (session: IndexedSession) => T) {
    this.registry.assertAvailable(id);
    const [value] = this.registry.project([id], (read) => {
      if (!read.index)
        throw new DomainError('unavailable', 'Conversation log is unavailable. See session diagnostics.');
      return project(read);
    });
    if (!value) throw new DomainError('not_found', 'Conversation not found');
    return value;
  }

  history(id: string, leafId?: string | null) {
    return this.readHistory(id, ({ index }) =>
      this.timeline.history(index.history(), this.runHistory(index).history, leafId),
    );
  }

  private inputs(id: string) {
    return this.registry.inspectLog(id, (log) => inboxProjection(log).inputs());
  }

  snapshot(id: string): SessionSnapshot {
    return this.readHistory(id, (read) => {
      const log = read.index.history();
      const replay = this.replay(id);
      return {
        ...this.timeline.history(log, this.runHistory(read.index).history),
        inputs: inboxProjection(log).inputs(),
        ...replay.activity(),
        ...this.projectStatus(read),
        epoch: replay.epoch,
        sequence: replay.sequence,
      };
    });
  }

  result(id: string, runId: string) {
    return this.registry.project([id], ({ index }) => {
      if (!index) return;
      const run = this.runHistory(index).history.settlement(runId);
      if (!run) return;
      const answer = runAnswer(index, run);
      return answer === undefined ? { run } : { run, answer };
    })[0];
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
    return this.inputs(id);
  }

  private async withTaskContext<T>(id: string, task: TaskContext, work: (ctx: Context) => Promise<T>) {
    const { signal } = task;
    const key = `session:${id}` as const;
    const scopes = this.ctx.harnessProfileScopes;
    const scope = await scopes.resolve(key, signal);
    signal.throwIfAborted();
    const scopeKey = this.registry.runScope(id);
    if (!scopeKey) throw new DomainError('not_found', 'Conversation not found');
    const fiber = tagScope(scope.extend(), scopeKey).plugin(() => {});
    try {
      await fiber;
      return await task.runIn(fiber, async () => {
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
    ctx.provide('harnessConversation', Service.track(execution));
    ctx.effect(() => () => execution.dispose());
    ctx.on('conversation/waiting-for-user-changed', (id) => execution.metadataChanged(id));
    ctx.on('harness/start', () => execution.recover());
    ctx.on('profile/committed', () => execution.projectionChanged());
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
