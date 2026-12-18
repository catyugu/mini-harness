import { Check } from 'typebox/value';
import {
  defaultMessageMode,
  isRunning,
  type SessionDelta,
  type SessionSnapshot,
  type RunInfo,
} from '@mini-harness/conversation-stream';
import { SubmissionTarget } from '@mini-harness/conversation-stream/shared';
import {
  branchEntry,
  type SessionCommit,
  type SessionHistoryPosition,
  type SessionLogReader,
  type SessionLogPort,
  type LogRecord,
  entryIdPattern,
} from '@mini-harness/session-log';
import { hasEvent, pendingEvents, postEvent } from '@mini-harness/session-event-delivery';
import { type SessionEvent } from '@mini-harness/session-event';
import type { SessionCreation, Sessions } from '@mini-harness/sessions';
import type { ResolvedModelOptions } from '@mini-harness/llm';
import type { PreparedInput } from '@mini-harness/run-execution';
import { FiberState, Service, type Context, type Plugin } from '@mini-harness/cordis';
import { DomainError } from '@mini-harness/operation-error';
import { tagScope, scopeTarget } from '@mini-harness/scopes';
import {
  terminal,
  type TaskContext,
  type TaskEvent,
  type TaskOptions,
  type TaskSnapshot,
} from '@mini-harness/tasks';
import type { RecordPublisher } from '@mini-harness/record-presentation';
import {
  toolCall,
  transcriptMessage,
  transcriptNamespace,
  transcriptSelection,
} from '@mini-harness/session-transcript';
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
} from '@mini-harness/conversation-inbox';

import { ActiveRun, SessionReplay } from './events.ts';
import { recordOwner } from '@mini-harness/session-record-view';
import { createTimelineProjection } from './history.ts';
import { presentTool } from '@mini-harness/tool-display';
import { recordRun, runAnswer, runHistory, runNamespace, runMessages } from './run-records.ts';
import { withExecutionInput } from './execution-input.ts';
import type {
  BranchSelectionInput,
  RevisionInput,
  RunSubmission,
  UserRetry,
} from '@mini-harness/conversation-submission';
import type { ConversationPort } from './index.ts';

const lanePrefix = 'conversation:';
const interruptReason = new DOMException('Interrupted by a new message', 'AbortError');
const stopReason = new DOMException('Stopped by the user', 'AbortError');

function assertHistoryPointer(value: unknown): asserts value is string | null {
  if (value !== null && (typeof value !== 'string' || !entryIdPattern.test(value)))
    throw new DomainError('invalid_input', 'Invalid history position');
}

function samePending(
  previous: ActiveRun['pending'],
  inputs: ReadonlyMap<string, unknown>,
  events: ReadonlyMap<string, string>,
) {
  if (inputs.size !== previous.inputs.size || events.size !== previous.events.size) return false;
  for (const id of previous.inputs) if (!inputs.has(id)) return false;
  for (const id of events.values()) if (!previous.events.has(id)) return false;
  return true;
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
    return this.activeRuns.has(id) || this.laneTask(id) !== undefined;
  }

  currentRun(id: string) {
    return this.activeRuns.get(id)?.handle;
  }

  private laneTask(id: string) {
    return this.ctx.harnessTasks.active(lanePrefix + id);
  }

  private get closing() {
    return this.ctx.harnessTasks.sealed || this.ctx.fiber.signal.aborted;
  }

  private assertOpen() {
    if (this.closing) throw new DomainError('unavailable', 'Conversation execution is closing');
  }

  private assertIdle(id: string) {
    this.registry.assertAvailable(id);
    this.assertOpen();
    if (this.busy(id)) throw new DomainError('conflict', 'Conversation is already running');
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

  private launch(
    id: string,
    log: SessionLogPort,
    inbox: ReturnType<typeof inboxProjection>,
    events: ReadonlyMap<string, string>,
  ) {
    if (this.recoverRun(log)) {
      inbox = inboxProjection(log);
      events = pendingEvents(log);
    }
    const pending = { inputs: new Set(inbox.pending.keys()), events: new Set(events.values()) };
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
    this.replay(id).publish({ type: 'run', ...this.summarize(id, snapshot, info, log.position), run: info });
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
    const info = run && this.projectRun(run, task);
    const settlement = type === 'transition' && ended ? info : undefined;
    try {
      if (run && settlement) {
        try {
          recordRun(this.registry, settlement);
        } catch (error) {
          run.writeError = new Error('Run settlement could not be saved', { cause: error });
          this.ctx.logger.error('Could not record run ' + task.id, error);
        } finally {
          this.activeRuns.delete(id);
        }
      }
      if (run || this.registry.get(id)) {
        const status = this.summarize(id, task, ended ? undefined : info, run?.log.position);
        const replay = this.replay(id);
        replay.publish(
          type === 'transition' && info && !run?.writeError
            ? { type: 'run', ...status, run: status.run ?? info }
            : { type: 'summary', ...status },
        );
      }
    } finally {
      if (ended && !run?.writeError) {
        if (settlement) this.runEnded(settlement);
        const interrupted = run?.handle.signal.reason === interruptReason;
        queueMicrotask(() => this.wake(id, interrupted ? undefined : run?.pending));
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

  private runs(id: string, position = this.registry.historyPosition(id)) {
    if (position?.hasRecords(runNamespace))
      return runHistory(position, (after) => this.registry.pluginRecords(id, runNamespace, { after }));
  }

  private liveInfo(run: ActiveRun | undefined, task: TaskSnapshot | undefined) {
    if (run && task && !terminal(task.state)) return this.projectRun(run, task);
  }

  info(id: string) {
    const run = this.activeRuns.get(id);
    return (
      this.liveInfo(run, run?.handle.snapshot()) ??
      (this.registry.metadata(id)?.logError ? undefined : this.latest(id))
    );
  }

  private latest(id: string, position?: SessionHistoryPosition) {
    const latest = this.runs(id, position)?.latest;
    if (
      (latest?.state === 'failed' || latest?.state === 'interrupted') &&
      (latest.inputEntryId !== null ||
        this.registry.inspectLog(id, (log) => failedSubmission(log, latest.id) !== undefined))
    )
      return { ...latest, retryable: true } as const;
    return latest;
  }

  committed(id: string, { entry, previousLeafId, leafId }: SessionCommit) {
    if (entry.type === 'branch-selection') return this.publishSnapshot(id);
    if (
      entry.type === 'plugin-record' &&
      entry.namespace === runNamespace &&
      entry.key === this.activeRuns.get(id)?.handle.id
    )
      return;
    const inboxChanged = entry.type === 'plugin-record' && entry.namespace === inboxNamespace;
    if (entry.id === leafId) {
      if (entry.parentId !== previousLeafId) return this.publishSnapshot(id);
      try {
        const log = this.registry.log(id);
        const commit = this.timeline.entry(log, entry);
        const inputs = transcriptMessage(entry)?.messageId ? { inputs: this.inputs(id) } : {};
        const status = this.status(id, log.position);
        this.replay(id).publish({ type: 'branch', leafId, ...commit, ...inputs, ...status });
      } catch (error) {
        this.ctx.logger.error('Could not process conversation commit ' + entry.id, error);
        this.publishSnapshot(id);
      }
    } else if (inboxChanged) {
      this.replay(id).publish({ type: 'inputs', inputs: this.inputs(id), ...this.status(id) });
    } else this.metadataChanged(id);
  }

  settlements(id: string) {
    return (
      this.runs(id)
        ?.settlements()
        .map(({ data }) => data) ?? []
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
      if (id !== retainId && !replay.watched && !this.busy(id)) this.replays.delete(id);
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
      if (!replay.watched) continue;
      const metadata = this.registry.metadata(id);
      if (!metadata || metadata.logError) continue;
      this.publishSnapshot(id);
    }
  }

  metadataChanged(id: string) {
    if (this.registry.get(id)) this.replay(id).publish({ type: 'summary', ...this.status(id) });
  }

  private status(id: string, position?: SessionHistoryPosition) {
    const run = this.activeRuns.get(id);
    const task = (run?.handle ?? this.laneTask(id))?.snapshot();
    return this.summarize(id, task, this.liveInfo(run, task), position);
  }

  private summarize(
    id: string,
    active: TaskSnapshot | undefined,
    info: RunInfo | undefined,
    position?: SessionHistoryPosition,
  ) {
    const metadata = this.registry.metadata(id);
    if (!metadata) throw new DomainError('not_found', 'Conversation not found');
    const { record, runScope, logError } = metadata;
    position = logError ? undefined : (position ?? this.registry.historyPosition(id));
    const modifiedAt = position?.modifiedAt ?? record.createdAt;
    info ??= position && this.latest(id, position);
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
    const scope = scopeTarget(this.ctx, runScope);
    return {
      summary: {
        ...record,
        updatedAt: lastRun && lastRun > modifiedAt ? lastRun : modifiedAt,
        waitingForUser:
          scope.bail(scope, 'conversation/waiting-for-user', id, position?.leafId ?? null) === true,
        ...(logError === undefined ? {} : { logError }),
        ...(run === undefined ? {} : { run }),
        ...(task === undefined ? {} : { task }),
      },
      ...(info === undefined ? {} : { run: info }),
    };
  }

  summary(id: string) {
    return this.status(id).summary;
  }

  async create(input: Omit<RunSubmission, 'target'> & Pick<SessionCreation, 'workspaceId' | 'options'>) {
    const { workspaceId, options, ...message } = input;
    this.assertOpen();
    const identity = submissionIdentity({ ...message, origin: message.origin ?? { source: 'user' } });
    const session = await this.registry.create(
      {
        ...(workspaceId === undefined ? {} : { workspaceId }),
        ...(options === undefined ? {} : { options }),
      },
      {
        key: 'conversation:' + identity.messageId,
        prepare: (session) => {
          const scope = session.workspaceId
            ? this.ctx.harnessProfileScopes.context(`workspace:${session.workspaceId}`)
            : this.ctx;
          const mode =
            message.mode ?? this.ctx.bail(scope, 'runs/default-message-mode') ?? defaultMessageMode;
          const record = prepareInboxSubmission(message, mode, identity);
          if (identity.origin.source === 'user') this.validateInput(scope, record.data.item);
          return [record];
        },
      },
    );
    if (message.fingerprint !== undefined)
      this.registry.inspectLog(session.id, (log) =>
        replayedSubmission(log, identity.messageId, message.fingerprint),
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

  inputRestriction(id: string, scope = this.registry.runScope(id)) {
    return this.ctx.bail(scopeTarget(this.ctx, scope), 'conversation/input-restriction', id);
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
      const { run, summary } = this.status(id, log.position);
      if (
        run?.id !== followup ||
        run.inputEntryId === null ||
        inbox.paused ||
        summary.waitingForUser ||
        pendingEvents(log).size
      )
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

  private validateDelivery(
    log: SessionLogReader,
    input: PreparedInput | SessionEvent,
    revision?: { parentId: string | null },
  ) {
    this.validateInput(
      this.ctx.harnessProfileScopes.context(`session:${log.sessionId}`),
      input,
      transcriptSelection(log, revision ? revision.parentId : log.leafId),
    );
  }

  private enqueue(log: SessionLogPort, record: ReturnType<typeof prepareInboxSubmission>) {
    const { sessionId: id } = log;
    const { item } = record.data;
    if (item.origin.source === 'user' || (item.origin.source === 'plugin' && item.origin.taskId))
      this.validateDelivery(log, item, item.revision);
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
      if (this.closing) return;
      const scope = this.registry.admissionScope(id);
      if (!scope) return;
      if (this.inputRestriction(id, scope)) return active;
      const log = this.registry.log(id);
      const inbox = inboxProjection(log);
      if (inbox.paused) return active;
      const pending = inbox.pending;
      if (run) {
        for (const { id, mode } of pending.values()) {
          if (mode !== 'interrupt' || run.pending.inputs.has(id)) continue;
          run.handle.cancel(interruptReason);
          break;
        }
        return active;
      }
      const events = pendingEvents(log);
      if (!pending.size && !events.size) return;
      // The live indexes can change in place. Compare their IDs with the captured Run.
      if (previous && samePending(previous, pending, events)) return;
      return this.launch(id, log, inbox, events);
    } catch (error) {
      // A peer can acquire the writer or delete the session after admission.
      if (error instanceof DomainError && (error.code === 'conflict' || error.code === 'not_found')) return;
      this.ctx.logger.error('Could not wake conversation ' + id, error);
    } finally {
      this.waking.delete(id);
    }
  }

  recover() {
    for (const { id } of this.registry.list()) {
      if (this.laneTask(id) || this.registry.metadata(id)?.logError) continue;
      try {
        const position = this.registry.historyPosition(id);
        if (!position) continue;
        const inbox = recoverInbox(this.registry, id, position);
        // Indexes identify candidates only. A peer may settle before we obtain the writer.
        if (this.runs(id, position)?.unfinished) this.recoverRun(this.registry.log(id));
        if (
          !inbox.paused &&
          (inbox.pending.size > 0 ||
            (hasEvent(this.registry, id) &&
              this.registry.inspectLog(id, (log) => pendingEvents(log).size > 0)))
        )
          this.wake(id);
      } catch (error) {
        if (error instanceof DomainError && error.code === 'conflict') continue;
        this.ctx.logger.error('Could not recover conversation ' + id, error);
      }
    }
  }

  private recoverRun(log: SessionLogPort) {
    const run = this.runs(log.sessionId, log.position)?.unfinished;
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
    this.registry.selectBranch(id, leafId, expectedLeafId, assertNoPendingInput);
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

  retry(id: string, runId: string, expectedLeafId: string | null, requested: UserRetry) {
    this.assertIdle(id);
    this.assertInputAllowed(id);
    const log = this.registry.log(id);
    if (log.leafId !== expectedLeafId)
      throw new DomainError('conflict', 'Conversation changed; refresh before retrying');
    const run = this.info(id);
    if (run?.id !== runId || (run.state !== 'failed' && run.state !== 'interrupted'))
      throw new DomainError('conflict', 'This run is no longer the failed conversation run');
    if (requested.origin?.source !== 'user')
      throw new DomainError('invalid_input', 'Only the user may retry a failed input');
    const options = prepareModelOptions(requested);
    if (run.inputEntryId === null) {
      const input = failedSubmission(log, runId);
      if (!input) throw new DomainError('conflict', 'No failed delivery to retry');
      this.validateDelivery(log, { ...input, ...options }, input.revision);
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
    this.validateDelivery(log, event);
    new Inbox(log).resume();
    this.postEvent(id, event);
  }

  history(id: string, leafId?: string | null) {
    this.registry.assertAvailable(id);
    return this.registry.inspectLog(id, (log) => this.timeline.history(log, leafId));
  }

  private inputs(id: string) {
    return this.registry.inspectLog(id, (log) => inboxProjection(log).inputs());
  }

  snapshot(id: string): SessionSnapshot {
    this.registry.assertAvailable(id);
    return this.registry.inspectLog(id, (log) => {
      const replay = this.replay(id);
      return {
        ...this.timeline.history(log),
        inputs: inboxProjection(log).inputs(),
        ...replay.activity(),
        ...this.status(id, log.position),
        epoch: replay.epoch,
        sequence: replay.sequence,
      };
    });
  }

  result(id: string, runId: string) {
    const run = this.runs(id)?.settlement(runId);
    if (!run) return;
    const answer = runAnswer(this.registry, run);
    return answer === undefined ? { run } : { run, answer };
  }

  watch(
    id: string,
    after: number,
    epoch: string | undefined,
    emit: (event: SessionDelta) => void,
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
