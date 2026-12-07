import type { Context } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import { freezeJson } from '@mini-harness/platform/json';
import type {
  SessionCommit,
  SessionHistoryPosition,
  SessionSnapshot,
  Sessions,
} from '@mini-harness/sessions/records';
import type { SessionOrigin, SessionRecord } from '@mini-harness/sessions/identity';
import { prepareInput } from '@mini-harness/input/prepare';
import { tagScope, scopeTarget } from '@mini-harness/plugin-api/scopes';
import { terminal, type TaskContext, type TaskEvent, type TaskOptions } from '@mini-harness/tasks/api';
import type { SessionLogReader } from '@mini-harness/sessions/log-api';
import { randomUUID } from 'node:crypto';
import { validateModelOptions } from '@mini-harness/llm/options';
import { isInputOrigin, isUserRecord, transcriptMessage } from './transcript.ts';
import { prepareRevision, prepareSubmission, recoverInput } from './inputs.ts';
import { assertNoPendingInput, Inbox, inboxNamespace, inboxProjection } from './inbox.ts';
import { isRunning, messageModes, recordPublisher, type RunEvent, type RunInfo } from './shared/stream.ts';
import { ActiveRun } from './events.ts';
import { projectEntry, projectTimeline } from './history.ts';
import { projectTool, type ToolContentProjection } from './tool-projection.ts';
import {
  initialAdmission,
  openingNamespace,
  openingRecord,
  recordRun,
  runAnswer,
  RunHistory,
  runRecord,
  runNamespace,
  runStateRecord,
} from './run-records.ts';
import { withExecutionInput, type OpeningInput } from './execution-input.ts';
import { assertCompleteHistory, assertHistoryPointer, snapshotEntries } from './fork.ts';
import type {
  AcceptedInput,
  BranchSelectionInput,
  ConversationExecutionPort,
  ConversationStart,
  ForkInput,
  RevisionInput,
  RunReceipt,
  RunSubmission,
} from './api.ts';

const lanePrefix = 'conversation:';
const interruptReason = new DOMException('Interrupted by a new message', 'AbortError');

export class ConversationExecution implements ConversationExecutionPort {
  readonly events = new EventTarget();
  private readonly activeRuns = new Map<string, ActiveRun>();
  // Only creation in this process may start an opening input. Recovery only settles it.
  private readonly freshAdmissions = new Set<string>();
  private readonly waking = new Set<string>();
  private readonly runHistories = new WeakMap<SessionHistoryPosition, RunHistory>();

  constructor(
    private readonly ctx: Context,
    private readonly registry: Sessions,
  ) {}

  private changed(id: string) {
    this.events.dispatchEvent(new CustomEvent('change', { detail: { id } }));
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
    options?: Pick<TaskOptions, 'id' | 'pool' | 'provider'>,
  ) {
    this.assertIdle(id);
    const lane = lanePrefix + id;
    return this.ctx.harnessTasks.start(
      {
        owner: lane,
        lane,
        ...options,
        provider: options?.provider ?? provider,
        signal: AbortSignal.any([provider.fiber.signal, this.ctx.fiber.signal]),
      },
      (task) => this.withRunContext(id, task, (ctx) => work(ctx, task)),
    );
  }

  runTask<T>(provider: Context, id: string, work: (ctx: Context, task: TaskContext) => Promise<T>) {
    this.assertIdle(id);
    if (this.registry.historyPosition(id)?.hasRecords(openingNamespace))
      this.registry.inspectLog(id, (log) => this.assertNoOpening(log));
    return this.startTask(provider, id, work);
  }

  private launch(
    id: string,
    {
      opening,
      admission,
      accepted,
    }: {
      opening?: OpeningInput;
      admission?: RunInfo;
      accepted?: (info: RunInfo) => void;
    } = {},
  ) {
    const record = this.registry.assertAvailable(id);
    const log = this.registry.log(id);
    const pending = admission ? undefined : new Set(new Inbox(log).pending().map(({ id }) => id));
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
            log,
            task,
            (event) => run.publish(event),
            (input) => strategy.execute(ctx, record, input),
            opening,
          ),
        );
      },
      { ...policy, id: admission?.id },
    );
    const result = task.result.finally(() => {
      if (run.writeError) throw run.writeError;
    });
    run = new ActiveRun({ ...task, result }, pending, record.ownerId, accepted, admission?.createdAt);
    void result.catch(() => {});
    try {
      if (!admission) recordRun(this.registry, this.projectRun(id, run));
    } catch (error) {
      task.cancel(error);
      throw error;
    }
    this.activeRuns.set(id, run);
    this.changed(id);
    return run.handle;
  }

  private projectRun(id: string, run: ActiveRun): RunInfo {
    const { id: taskId, state, startedAt, finishedAt, error } = run.handle.snapshot();
    return {
      id: taskId,
      sessionId: id,
      state,
      createdAt: run.admittedAt,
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
    const opening = runs.opening(position);
    if (opening && !runs.settlement(opening.id)) return opening;
    const latest = runs.latest(position);
    if (latest?.state === 'failed' && (latest.inputEntryId !== null || latest.id === opening?.id))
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
    if (entry.type === 'plugin-record' && entry.namespace === inboxNamespace)
      this.ctx.emit('conversation/inbox-changed', id);
    const run = this.activeRuns.get(id);
    if (!run || entry.id !== leafId) return;
    let accepted: AcceptedInput | undefined;
    try {
      const message = transcriptMessage(entry);
      if (message?.runId === run.handle.id) {
        if (isUserRecord(message)) {
          run.inputEntryId = entry.id;
          accepted = {
            sessionId: id,
            inputEntryId: entry.id,
            ownerId: run.ownerId,
            source: message.origin.source,
            runSource: (run.source ??= message.origin.source),
            model: message.selection?.model,
          };
          if (message.inboxId) this.ctx.emit('conversation/inbox-changed', id);
          else run.takeRevisionReceipt()?.(this.projectRun(id, run));
        } else if (message.message.role === 'assistant') {
          run.answerEntryId = entry.id;
        }
      }
      const commit = projectEntry(this.registry.log(id), entry, this.toolContent(id));
      run.publish({ type: 'branch', leafId, ...commit, forked: entry.parentId !== previousLeafId });
    } catch (error) {
      this.ctx.logger.error('Could not process conversation commit ' + entry.id, error);
      run.resetReplay();
    }
    if (accepted) {
      const target = scopeTarget(this.ctx, this.registry.runScope(id));
      void this.ctx.parallel(target, 'runs/input-accepted', accepted).catch(this.reportObserverError);
    }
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
    const preferredMode =
      origin.source === 'user' && input.mode === undefined
        ? this.ctx.bail(scopeTarget(this.ctx, this.registry.runScope(id)), 'runs/default-message-mode')
        : input.mode;
    const mode = inbox.admit(origin, preferredMode);
    validateModelOptions(input.model, input.thinkingLevel);
    inbox.enqueue({
      id: messageId,
      mode,
      origin,
      model: input.model,
      thinkingLevel: input.thinkingLevel,
      ...prepareSubmission(this.registry, id, input.message, input.attachments),
    });
    const active = this.laneTask(id);
    if (!active) this.wake(id);
    else if (this.currentRun(id)?.id === active.id && mode === 'interrupt' && !inbox.paused)
      active.cancel(interruptReason);
    return messageId;
  }

  stop(id: string, runId: string) {
    const current = this.currentRun(id);
    if (current?.id !== runId || current.signal.aborted || terminal(current.snapshot().state)) return false;
    this.assertOpen();
    new Inbox(this.registry.log(id)).pause();
    return current.cancel(new DOMException('Stopped by the user', 'AbortError'));
  }

  private assertNoOpening(log: SessionLogReader) {
    if (initialAdmission(log)) throw new DomainError('conflict', 'Conversation has an admitted Run');
  }

  private wake(id: string, previous?: ReadonlySet<string>) {
    if (this.waking.has(id) || this.laneTask(id) || this.activeRuns.has(id)) return;
    this.waking.add(id);
    try {
      this.assertOpen();
      this.registry.assertAvailable(id);
      const log = this.registry.log(id);
      const inbox = new Inbox(log);
      const opening = initialAdmission(log);
      if (opening && this.startOpening(log, inbox, opening)) return;
      const pending = inbox.pending();
      if (inbox.paused || !pending.length) return;
      // Retry only when the previous executor advanced the inbox or new work arrived.
      if (previous && pending.length === previous.size && pending.every(({ id }) => previous.has(id))) return;
      this.launch(id);
    } catch (error) {
      if (error instanceof DomainError && ['not_found', 'conflict', 'unavailable'].includes(error.code))
        return;
      this.ctx.logger.error('Could not wake conversation ' + id, error);
    } finally {
      this.waking.delete(id);
    }
  }

  private startOpening(
    log: SessionLogReader,
    inbox: Inbox,
    { admission, input }: NonNullable<ReturnType<typeof initialAdmission>>,
  ) {
    if (!this.freshAdmissions.delete(admission.id)) {
      const interrupted = this.interruptedRun(log, admission);
      recordRun(this.registry, interrupted);
      this.runEnded(interrupted);
      return false;
    }
    let run;
    try {
      run = this.launch(admission.sessionId, { admission, opening: { input } });
    } catch (error) {
      const failed: RunInfo = {
        ...admission,
        state: 'failed',
        finishedAt: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error),
      };
      recordRun(this.registry, failed);
      this.runEnded(failed);
      return false;
    }
    if (!inbox.paused && inbox.pending().some(({ mode }) => mode === 'interrupt'))
      run.cancel(interruptReason);
    return true;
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
          return { interrupted, wake: !inbox.paused && inbox.pending.size > 0 };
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
        return isUserRecord(message) && message.runId === run.id;
      });
    return {
      ...run,
      inputEntryId: input?.id ?? run.inputEntryId,
      state: 'interrupted',
      finishedAt: new Date().toISOString(),
      error: 'Run interrupted before settlement was recorded',
    };
  }

  async createAndStart({
    ownerId,
    origin,
    title,
    input,
    initialize,
  }: ConversationStart): Promise<RunReceipt> {
    this.assertOpen();
    const { model, thinkingLevel, origin: inputOrigin = { source: 'plugin' } } = input;
    validateModelOptions(model, thinkingLevel);
    if (!isInputOrigin(inputOrigin)) throw new DomainError('invalid_input', 'Invalid input origin');
    const { files, ...prepared } = prepareInput(input.message, input.attachments);
    const opening = {
      ...prepared,
      model: model && { ...model },
      thinkingLevel,
      origin: { ...inputOrigin },
    };
    const runId = randomUUID();
    this.freshAdmissions.add(runId);
    try {
      const { id: sessionId } = await this.createSession({ ownerId, title }, origin, (session) => {
        const receipt = Object.freeze({ sessionId: session.id, runId });
        const records = initialize?.(receipt) ?? [];
        if (records.some(({ namespace }) => namespace === runNamespace || namespace === openingNamespace))
          throw new DomainError('invalid_input', 'Cannot initialize Execution-owned Run records');
        const admission: RunInfo = {
          id: runId,
          sessionId: session.id,
          createdAt: session.createdAt,
          state: 'queued',
          inputEntryId: null,
          sequence: 0,
        };
        return {
          initialization: [runStateRecord(admission), openingRecord(runId, opening), ...records],
          attachments: files,
        };
      });
      this.wake(sessionId);
      return { sessionId, runId };
    } finally {
      this.freshAdmissions.delete(runId);
    }
  }

  async reviseAndStart(id: string, input: RevisionInput) {
    const opening = this.withHistoryChange(id, input.expectedLeafId, (log) =>
      prepareRevision(this.registry, log, input),
    );
    return new Promise<RunInfo>((resolve, reject) => {
      const task = this.launch(id, { opening, accepted: resolve });
      const settle = () => {
        const info = this.settlement(id, task.id);
        if (!info) throw new Error('Revision settlement could not be saved');
        resolve(info);
      };
      void task.result.then(settle, settle).catch(reject);
    });
  }

  private withHistoryChange<T>(
    id: string,
    expectedLeafId: string | null,
    apply: (log: SessionLogReader) => T,
  ) {
    this.assertIdle(id);
    assertHistoryPointer(expectedLeafId);
    const target = scopeTarget(this.ctx, this.registry.runScope(id));
    if (this.ctx.bail(target, 'conversation/waiting-for-user', id))
      throw new DomainError('conflict', 'Conversation is waiting for the user');
    return this.registry.inspectLog(id, (log) => {
      this.assertNoOpening(log);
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
    this.withHistoryChange(id, expectedLeafId, (log) => {
      if (leafId !== log.leafId) assertCompleteHistory(log, log.branch(leafId), leafId);
    });
    if (leafId !== expectedLeafId) this.registry.log(id).select(leafId, expectedLeafId);
  }

  async fork(id: string, { sourceEntryId, ownerId, title }: ForkInput) {
    return this.createSession({ ownerId, title }, { sessionId: id, entryId: sourceEntryId });
  }

  private createSession(
    input: { ownerId: string | null; title?: string },
    origin: SessionOrigin | null,
    initialize?: (session: Readonly<SessionRecord>) => Omit<SessionSnapshot, 'entries'>,
  ) {
    this.assertOpen();
    const { title } = input;
    if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 140))
      throw new DomainError('invalid_input', 'Title must contain 1–140 characters');
    if (origin === null)
      return this.registry.createInitialized(input, null, (session) => {
        this.assertOpen();
        return { ...initialize?.(session), entries: [] };
      });
    const { sessionId, entryId } = origin;
    assertHistoryPointer(entryId);
    return this.registry.createInitialized(input, { sessionId, entryId }, (log, branch, session) => {
      this.assertOpen();
      assertCompleteHistory(log, branch, entryId);
      const target = scopeTarget(this.ctx, this.registry.runScope(sessionId));
      const permission = this.ctx.bail(target, 'conversation/fork-initialization', sessionId);
      const { initialization = [], attachments } = initialize?.(session) ?? {};
      return {
        entries: snapshotEntries(log, branch),
        initialization: permission ? [...initialization, permission] : initialization,
        attachments,
      };
    });
  }

  toolCallPosition(id: string, runId: string, callId: string) {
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
          return { entryId: entry.id, parentId: entry.parentId };
        entryId = entry.parentId;
      }
      throw new DomainError('not_found', 'Tool call not found in active conversation history');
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
    return {
      ...history,
      ...(active?.activity() ?? { partial: '', records: [] }),
      run: this.info(id),
    };
  }

  private settlement(id: string, runId: string) {
    const position = this.registry.historyPosition(id);
    if (position) return this.runHistory(id, position)?.settlement(runId);
  }

  result(id: string, runId: string) {
    const run = this.settlement(id, runId);
    if (!run) return;
    return { run, answer: runAnswer(this.registry, run) };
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

  hasInbox(id: string, messageId: string) {
    return this.registry.inspectLog(id, (log) => inboxProjection(log).seen.has(messageId));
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
    await scopes.prepare(key, signal);
    signal.throwIfAborted();
    const scope = scopes.context(key);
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
          await context.fiber.run(async (signal) => {
            const release = await callback(fiber.ctx, id, signal);
            if (!release) return;
            if (signal.aborted) await release();
            else fiber.ctx.effect(() => context.effect(() => release));
          }, signal);
        }
        return work(fiber.ctx);
      });
    } finally {
      await fiber.dispose();
    }
  }
}
