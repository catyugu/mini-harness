import type { Context } from 'mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import type { SessionStore } from '@mini-harness/sessions/records';
import { isRunning, type RunInfo } from './shared/run-state.ts';
import { tagScope, scopeTarget } from '@mini-harness/plugin-api/scopes';
import type { ProfileScopes } from '@mini-harness/plugin-api/configuration';
import { terminal, type TaskEvent, type TaskPort, type TaskSnapshot } from '@mini-harness/tasks/api';
import type { CapabilityObservation } from '@mini-harness/plugin-api/observations';
import { recordPublisher, type RunEvent, type RunHistory } from './shared/stream.ts';
import { recordRun, runRecords, settledPrefix } from './run-records.ts';
import { RunEvents, runSnapshot } from './events.ts';
import type { RunPolicy, RunPort, RunWork } from './api.ts';

function projectRun(
  sessionId: string,
  task: TaskSnapshot,
  details: Pick<RunInfo, 'inputEntryId' | 'answerEntryId' | 'sequence'>,
): RunInfo {
  return {
    ...details,
    id: task.id,
    sessionId,
    state: task.state,
    startedAt: task.createdAt,
    executedAt: task.startedAt,
    finishedAt: task.finishedAt,
    error: task.error,
  };
}

export class Runs implements RunPort {
  readonly events = new EventTarget();
  private readonly streams = new Map<string, RunEvents>();

  constructor(
    private readonly ctx: Context,
    private readonly registry: SessionStore,
    private readonly tasks: TaskPort,
    private readonly scopes: ProfileScopes,
    private readonly observe: (event: CapabilityObservation, signal?: AbortSignal) => void,
  ) {}

  private changed(id: string) {
    this.events.dispatchEvent(new CustomEvent('change', { detail: { id } }));
  }

  current(id: string) {
    const task = this.tasks.active(this.lane(id));
    return task && (this.streams.get(id)?.handle ?? task);
  }

  private lane(id: string) {
    return 'conversation:' + id;
  }

  assertOpen() {
    if (this.tasks.sealed) throw new DomainError('unavailable', 'Runs are closing');
  }

  activity(id: string) {
    return this.streams.get(id)?.activity() ?? { partial: undefined, tools: [], records: [] };
  }

  liveRecords(id: string, runId: string) {
    return recordPublisher((event) => {
      const events = this.streams.get(id);
      if (!events || events.info.id !== runId || !isRunning(events.info))
        throw new DomainError('not_found', 'Run not found');
      events.publish(event);
    });
  }

  publishBranch(id: string, event: import('@mini-harness/sessions/display-record').RecordAppend) {
    this.streams.get(id)?.publish({ type: 'branch', ...event });
  }

  assertIdle(id: string) {
    const record = this.registry.assertAvailable(id);
    this.assertOpen();
    if (this.current(id)) throw new DomainError('conflict', 'Conversation is already running');
    return record;
  }

  private taskChanged(id: string, { type, task }: TaskEvent) {
    if (type !== 'transition') return;
    const events = this.streams.get(id);
    if (events?.info.id !== task.id) return;
    const info = events.info;
    const firstAdmission = !info.executedAt && task.state === 'running';
    const ended = terminal(task.state);
    try {
      const next = projectRun(id, task, {
        inputEntryId: info.inputEntryId,
        answerEntryId: info.answerEntryId,
        sequence: info.sequence + 1 + Number(task.state === 'failed' && Boolean(task.error)),
      });
      if (ended) recordRun(this.registry, next);
      if (next.state === 'failed' && next.error) events.publish({ type: 'error', error: next.error });
      Object.assign(info, next, { sequence: info.sequence });
      events.publish({ type: 'run', run: next });
      if (firstAdmission)
        this.observe({ type: 'run-started', sessionId: id, run: next }, this.current(id)?.signal);
    } catch (error) {
      this.ctx.logger.error('Could not record run ' + task.id, error);
      events.writeError = new Error('Run settlement could not be saved', { cause: error });
      events.publish({ type: 'error', error: events.writeError.message });
    } finally {
      if (ended) {
        this.streams.delete(id);
        events.close();
      }
      this.changed(id);
    }
  }

  start<T>(id: string, work: (ctx: Context, task: RunWork) => Promise<T>) {
    this.assertIdle(id);
    const lane = this.lane(id);
    const context = this.scopes.context(`session:${id}`);
    const policy: RunPolicy | undefined = context.bail('runs/policy', id);
    let events: RunEvents;
    const task = this.tasks.start<T>(
      {
        owner: lane,
        lane,
        onEvent: (event) => this.taskChanged(id, event),
        provider: policy?.provider ?? this.ctx,
        signal: this.ctx.fiber.signal,
        pool: policy?.pool,
      },
      (task) =>
        this.withRunContext(id, task.signal, (ctx, signal) =>
          work(ctx, {
            ...task,
            signal,
            publish: (event) => {
              events.publish(event);
            },
          }),
        ),
    );
    const info = projectRun(id, task.snapshot(), { sequence: 0, inputEntryId: null });
    try {
      recordRun(this.registry, info);
    } catch (error) {
      task.cancel(error);
      throw error;
    }
    const result = task.result.finally(() => {
      if (events.writeError) throw events.writeError;
    });
    const settled = (answer?: string) => {
      if (!events.writeError)
        this.observe({ type: 'run-ended', sessionId: id, run: structuredClone(info), answer });
    };
    void result.then(
      (value) => settled(typeof value === 'string' ? value : undefined),
      () => settled(info.error),
    );
    const handle = { ...task, result };
    void result.catch(() => {});
    events = new RunEvents(info, handle);
    this.streams.set(id, events);
    this.changed(id);
    return handle;
  }

  tracked(id: string) {
    return this.streams.has(id);
  }

  recover() {
    for (const { id } of this.registry.list()) {
      if (this.current(id)) continue;
      const run = this.info(id);
      if (run && isRunning(run)) {
        const ended: RunInfo = {
          ...run,
          state: 'interrupted',
          finishedAt: new Date().toISOString(),
          error: 'Run interrupted before settlement was recorded',
        };
        recordRun(this.registry, ended);
        this.observe({ type: 'run-ended', sessionId: id, run: ended });
      }
    }
  }

  info(id: string): RunInfo | undefined {
    const info = this.streams.get(id)?.info ?? runRecords(this.registry, id, { limit: 1 })[0]?.data;
    return info && structuredClone(info);
  }

  settlements(id: string) {
    return runRecords(this.registry, id, { keyPrefix: settledPrefix }).map(({ data }) => data);
  }

  settlement(id: string, runId: string) {
    return runRecords(this.registry, id, { key: settledPrefix + runId })[0]?.data;
  }

  async wait(id: string, waitFor: ((taskId: string) => Promise<void>) | undefined, signal: AbortSignal) {
    const events = this.streams.get(id);
    if (!events) return this.info(id);
    const taskId = events.info.id;
    if (waitFor) await waitFor(taskId);
    else await this.tasks.wait(taskId, signal);
    if (events.writeError) throw events.writeError;
    return structuredClone(events.info);
  }

  async remove(id: string) {
    await this.tasks.removeOwner(this.lane(id));
  }

  watch(
    id: string,
    runId: string,
    after: number,
    history: () => RunHistory,
    emit: (event: RunEvent) => void,
    end?: () => void,
  ) {
    const events = this.streams.get(id);
    const info = this.info(id);
    if (!info || info.id !== runId) throw new DomainError('not_found', 'Run not found');
    // A restarted run has no volatile delta cursor; its durable interrupted snapshot is authoritative.
    if (!Number.isSafeInteger(after) || after < 0 || (after > info.sequence && info.state !== 'interrupted'))
      throw new DomainError('invalid_input', 'Invalid event cursor');
    if (events) return events.watch(after, emit, history, end);
    emit(runSnapshot(info, history()));
    return () => {};
  }

  async runTask<T>(
    provider: Context,
    id: string,
    work: (ctx: Context, signal: AbortSignal, taskId: string) => Promise<T>,
  ) {
    this.assertIdle(id);
    const task = this.tasks.start(
      { owner: this.lane(id), lane: this.lane(id), provider, signal: this.ctx.fiber.signal },
      ({ id: taskId, signal }) => this.withRunContext(id, signal, (ctx, signal) => work(ctx, signal, taskId)),
    );
    this.changed(id);
    try {
      return await task.result;
    } finally {
      this.changed(id);
      this.events.dispatchEvent(new CustomEvent('idle', { detail: { id } }));
    }
  }

  private async withRunContext<T>(
    id: string,
    signal: AbortSignal,
    work: (ctx: Context, signal: AbortSignal) => Promise<T>,
  ) {
    const key = `session:${id}` as const;
    await this.scopes.prepare(key, signal);
    signal.throwIfAborted();
    const scope = this.scopes.context(key);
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
