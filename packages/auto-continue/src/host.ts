import { networkInterfaces } from 'node:os';
import type { Static } from 'typebox';
import type { Context, Plugin } from '@mini-harness/cordis';
import {
  transcriptMessage,
  originalToolExecution,
  deliveredToolResult,
  type RunInfo,
} from '@mini-harness/conversation';
import { defineConfig } from '@mini-harness/platform/config';
import { DomainError } from '@mini-harness/platform/errors';
import type { PluginRecord } from '@mini-harness/sessions/log-api';
import { contributeFrontend } from '@mini-harness/platform/modules';
import { ConfigSchema, continuation, modes, type Mode } from './index.ts';
import { marked, Guard } from './guard.ts';

const namespace = 'auto-continue';
interface State {
  mode: Mode | 'default';
  retries: number;
  iterations: number | 'done';
  guard?: string;
  source?: string;
}
const initial: State = { mode: 'default', retries: 0, iterations: 0 };
function policyRecord(data: State): PluginRecord<State> {
  return { type: 'plugin-record', namespace, key: 'policy', category: 'execution', data };
}
function offline() {
  // Interface enumeration can be unavailable, and local proxies need no external interface.
  if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY) return false;
  try {
    return !Object.values(networkInterfaces()).some((group) => group?.some((address) => !address.internal));
  } catch {
    return false;
  }
}
function setup(ctx: Context) {
  const { harnessConversation: runs, harnessSessions: sessions } = ctx;
  const config = () => ctx.fiber.effectiveConfig as Static<typeof ConfigSchema>;
  ctx.on('internal/update', () => {
    ctx.get('harnessChanges')?.invalidate(namespace);
  });
  const signal = ctx.fiber.signal;
  const plans = new Map<string, ReturnType<typeof setTimeout>>();
  const queued = new Map<string, string>();
  const guards = new Map<string, Guard>();
  const read = (id: string): State =>
    sessions.pluginRecords<State>(id, namespace, { key: 'policy' })[0]?.data ?? initial;
  const resolveMode = (mode: State['mode']) => (mode === 'default' ? config().defaultMode : mode);
  ctx.on('session/initialize', (_session, records, options) => {
    if (!options.has(namespace)) return;
    const mode = modes.find((value) => value === options.get(namespace));
    if (!mode) throw new DomainError('invalid_input', 'Invalid Auto Continue mode');
    options.delete(namespace);
    records.push(policyRecord({ ...initial, mode }));
  });
  const enabled = (id: string) => {
    const state = read(id);
    if (!sessions.get(id)) return 'off';
    if (
      sessions.get(id)?.ownerId &&
      (!config().resumeSubagents ||
        sessions.ancestors(id).some((parent) => {
          const policy = read(parent.id);
          return policy.mode === 'off' || runs.info(parent.id)?.cancellationReason === 'stop';
        }))
    )
      return 'off';
    return resolveMode(state.mode);
  };
  const changed = (id: string) => ctx.get('harnessChanges')?.invalidate(namespace, id);
  function save(id: string, data: State) {
    sessions.log(id).append(policyRecord(data));
    changed(id);
  }
  function cancel(id: string) {
    const timeout = plans.get(id);
    if (timeout) {
      clearTimeout(timeout);
      plans.delete(id);
      changed(id);
    }
    const message = queued.get(id);
    if (message) {
      queued.delete(id);
      if (sessions.get(id) && !signal.aborted) runs.cancelQueue(id, message);
    }
  }
  ctx.effect(() => {
    const remove = sessions.registerResources({
      drain(ids) {
        for (const id of ids) cancel(id);
      },
    });
    return () => {
      remove();
      for (const timer of plans.values()) clearTimeout(timer);
      plans.clear();
      for (const [id, message] of queued) if (sessions.get(id)) runs.cancelQueue(id, message);
      queued.clear();
      guards.clear();
    };
  });
  ctx.inject(['harnessRoutes', 'harnessChanges'], (web) => {
    contributeFrontend(web, 'browser', '@catyugu/mini-harness/auto-continue/frontend/browser');
    web.harnessChanges.register(namespace);
    const status = (id: string) => {
      sessions.assertAvailable(id);
      const { mode } = read(id);
      return { mode: resolveMode(mode), pending: plans.has(id) };
    };
    web.harnessRoutes.expose(continuation, {
      read: ({ id }) => status(id),
      change({ id, action }) {
        sessions.assertAvailable(id);
        if (action === resolveMode(read(id).mode)) return status(id);
        if (action === 'off') for (const child of sessions.descendants([id])) cancel(child);
        else cancel(id);
        save(id, { ...initial, mode: action });
        return status(id);
      },
    });
  });

  function guard(id: string) {
    const task = runs.currentRun(id);
    if (!task || task.signal.aborted || enabled(id) === 'off' || runs.summary(id).waitingForUser) return;
    if (task.cancel(new Error('Repeated output without progress'))) save(id, { ...read(id), guard: task.id });
  }
  ctx.on('runs/setup', (_, id) => {
    const task = runs.currentRun(id);
    if (!task || enabled(id) === 'off') return;
    const detector = new Guard();
    guards.set(id, detector);
    const detach = runs.watch(id, 0, undefined, (event) => {
      if (event.type === 'assistant-start') detector.start();
      if (event.type === 'delta' && detector.delta(event.text) && runs.currentRun(id) === task) guard(id);
    });
    const close = () => {
      signal.removeEventListener('abort', close);
      detach();
      if (guards.get(id) === detector) guards.delete(id);
    };
    void task.result.then(close, close);
    signal.addEventListener('abort', close, { once: true });
  });
  ctx.on('session/changed', ({ id, commit }) => {
    if (!commit) return;
    if (plans.has(id)) cancel(id);
    if (guards.get(id)?.observe(commit.entry)) guard(id);
  });
  ctx.on('conversation/input-restriction-changed', (id) => {
    if (runs.inputRestriction(id)) cancel(id);
  });
  ctx.on('conversation/waiting-for-user-changed', (id) => {
    if (runs.summary(id).waitingForUser) cancel(id);
  });
  ctx.on('conversation/input-delivered', ({ sessionId: id, source, messageId }) => {
    if (messageId === queued.get(id)) queued.delete(id);
    if (source === 'user') {
      const state = read(id);
      if (state.retries || state.iterations || state.guard || state.source)
        save(id, { ...initial, mode: state.mode });
    }
  });
  function plan(run: RunInfo) {
    const { sessionId: id } = run;
    const mode = enabled(id);
    const settings = config();
    if (mode === 'off' || !run.inputEntryId || signal.aborted || runs.info(id)?.id !== run.id) return;
    if (run.state === 'cancelled' && run.cancellationReason) return;
    const state = read(id);
    if (state.source === run.id || state.iterations === 'done' || plans.has(id)) return;
    const position = sessions.historyPosition(id)!;
    const entry = run.assistantEntryId ? sessions.entry(id, run.assistantEntryId) : undefined;
    const assistant = transcriptMessage(entry)?.message;
    const output = assistant?.role === 'assistant' ? assistant : undefined;

    let reason: string;
    let interruptedAt: number | undefined;
    const answer =
      run.state === 'completed' && output?.stopReason === 'stop'
        ? runs.result(id, run.id)?.answer
        : undefined;
    let loop = false;
    if (run.state === 'interrupted') {
      const activity = position.leafId && sessions.entry(id, position.leafId);
      if (!activity) return;
      interruptedAt = Date.parse(activity.timestamp);
      if (output?.stopReason === 'error' && output.errorKind !== 'transient') return;
      if (output?.stopReason === 'aborted' && output.errorKind && output.errorKind !== 'transient') return;
      reason = 'The host was interrupted.';
    } else if (run.state === 'cancelled' && !run.cancellationReason && state.guard === run.id) {
      reason = 'Repetition detected. Change approach and verify progress before continuing.';
    } else if (run.state === 'failed' && output?.stopReason === 'error' && output.errorKind === 'transient') {
      reason = 'The model request failed after request-level retries.';
    } else if (run.state === 'completed' && output?.stopReason === 'length') {
      reason = 'The previous response reached its output limit. Resume without repeating it.';
    } else if (run.state === 'completed' && output?.stopReason === 'stop') {
      if (!answer?.trim()) reason = 'The last turn produced no visible answer. Provide the missing result.';
      else if (mode === 'loop') {
        reason = '';
        loop = true;
      } else return;
    } else return;
    const { iterations, retries } = state;
    const nextIterations = iterations + Number(loop);
    const allowed = (policy: Static<typeof ConfigSchema>) => {
      if (
        interruptedAt !== undefined &&
        (!policy.resumeOnStartup || Date.now() - interruptedAt > policy.resumeWindowMs)
      )
        return false;
      if (loop && answer && marked(answer, policy.stopMarker)) {
        save(id, { ...state, iterations: 'done' });
        return false;
      }
      return loop ? iterations < policy.maxLoopIterations : retries < policy.maxRetries;
    };
    if (!allowed(settings)) return;
    if (runs.summary(id).waitingForUser || runs.inputRestriction(id)) return;
    // A cancelled startup plan must not be armed again by another restart.
    if (run.state === 'interrupted') save(id, { ...state, source: run.id });
    const sequence = position.sequence;
    const delay =
      loop || !retries
        ? settings.graceMs
        : Math.max(
            settings.graceMs,
            Math.min(settings.maxBackoffMs, settings.cooldownMs * 2 ** (retries - 1)),
          );
    function schedule(ms: number) {
      plans.set(id, setTimeout(submit, ms));
      changed(id);
    }
    function submit() {
      plans.delete(id);
      if (signal.aborted) return;
      try {
        changed(id);
        const current = config();
        if (
          sessions.historyPosition(id) !== position ||
          position.sequence !== sequence ||
          enabled(id) !== mode ||
          runs.info(id)?.id !== run.id ||
          !allowed(current)
        )
          return;
        if (output?.errorKind === 'transient' && offline()) {
          schedule(Math.max(5000, current.cooldownMs));
          return;
        }
        const log = { entry: (key: string) => sessions.entry(id, key) };
        let last = position.leafId ? log.entry(position.leafId) : undefined;
        if (
          last?.id === entry?.id &&
          last?.parentId &&
          !output?.content.some((part) => part.type === 'toolCall')
        )
          last = log.entry(last.parentId);
        const execution = originalToolExecution(log, last);
        const fact = execution?.runId === run.id ? execution.fact : undefined;
        let tool = 'Tool side effects may be unknown.';
        if (fact?.state === 'skipped' || fact?.state === 'denied')
          tool = 'The last tool did not run. Respect any refusal.';
        if (fact?.state === 'finished')
          tool = deliveredToolResult(log, last)
            ? 'The last tool finished.'
            : 'The last tool finished without result delivery.';
        const message = [
          loop
            ? current.loopPrompt +
              ' When complete, finish with this marker alone on a line: ' +
              current.stopMarker
            : reason,
          loop ? '' : current.continuePrompt,
          tool,
          'Inspect workspace and external state first. Never replay uncertain side effects or bypass user approval.',
        ]
          .filter(Boolean)
          .join(' ');
        const messageId = namespace + ':' + run.id;
        const request = {
          message,
          messageId,
          origin: { source: 'plugin' as const, taskId: run.id, label: 'Auto continue' },
        };
        if (run.state === 'failed' || run.state === 'interrupted')
          runs.retry(id, run.id, position.leafId, request);
        else runs.send(id, request);
        queued.set(id, messageId);
        save(id, {
          mode: state.mode,
          source: run.id,
          retries: retries + Number(!loop),
          iterations: nextIterations,
        });
        const next = runs.currentRun(id);
        if (next) {
          runs.records(id).present({ kind: 'continuation', title: 'Auto continue', content: reason });
          const parent = sessions.get(id)?.ownerId;
          if (parent)
            runs.postEvent(parent, {
              namespace,
              key: next.id,
              title: 'Subagent recovery',
              text: `Subagent ${id} continues Run ${run.id} as ${next.id}. Check this Run before reassigning.`,
            });
        }
      } catch (error) {
        ctx.logger.debug('Follow-up skipped: %s', String(error));
      }
    }
    schedule(delay);
  }
  ctx.once('harness/open', () => {
    if (!config().resumeOnStartup) return;
    for (const session of sessions.list()) {
      if (sessions.metadata(session.id)?.logError) continue;
      try {
        const position = sessions.historyPosition(session.id);
        if (!position || Date.now() - Date.parse(position.modifiedAt) > config().resumeWindowMs) continue;
        const latest = runs.info(session.id);
        if (latest?.state === 'interrupted') plan(latest);
      } catch (error) {
        ctx.logger.warn('Could not check interrupted Run: %s', String(error));
      }
    }
  });
  ctx.on('runs/ended', (run) => {
    const id = run.sessionId;
    if (run.cancellationReason === 'stop') {
      for (const child of sessions.descendants([id])) cancel(child);
    }
    queued.delete(id);
    const parent = sessions.get(id)?.ownerId;
    if (parent && config().resumeSubagents && run.inputEntryId) {
      const original = transcriptMessage(sessions.entry(id, run.inputEntryId))?.origin;
      if (
        original?.source === 'plugin' &&
        original.taskId &&
        original.taskId === read(id).source &&
        sessions.get(parent)
      )
        runs.postEvent(parent, {
          namespace,
          key: run.id + ':end',
          title: 'Subagent recovery settled',
          text: `Subagent ${id} recovery ${run.id} for ${original.taskId} ${run.state}. ${runs.result(id, run.id)?.answer ?? run.error ?? ''}`,
        });
    }
    if (run.state !== 'interrupted') plan(run);
  });
}
export default {
  Config: defineConfig(ConfigSchema),
  inject: ['harnessConversation', 'harnessSessions'],
  apply: setup,
} satisfies Plugin.Object;
