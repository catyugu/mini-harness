import type { Context } from 'mini-harness/cordis';
import type { ConversationExecutionPort } from '@mini-harness/conversation-execution/api';
import type { PluginRecordQuery, SessionLogPort } from '@mini-harness/sessions/records';
import { DomainError } from '@mini-harness/platform/errors';
import { waitFor } from '@mini-harness/platform/wait';
import { terminal, type TaskHandle } from '@mini-harness/tasks/api';
import { executePreparedTool, prepareTool } from '@mini-harness/tools/invocation';
import type { ToolContext, ToolResult, ToolUpdate } from '@mini-harness/tools/api';
import type { Work, WorkOutput } from '../shared/work.ts';
import { WorkOutputRing, readWorkOutput } from './output.ts';

const namespace = 'background/work';
const outputNamespace = 'background/output';
const emptyOutput: WorkOutput = { cursor: 0, truncated: false, chunks: [] };

const save = (log: SessionLogPort, namespace: string, key: string, data: unknown) =>
  log.append({ type: 'plugin-record', namespace, category: 'execution', key, data });

interface ActiveWork {
  sessionId: string;
  snapshot(): Work;
  handle: TaskHandle<ToolResult>;
  output: WorkOutputRing;
  settlement: Promise<Work>;
}

export class Background {
  private readonly active = new Map<string, ActiveWork>();

  constructor(private readonly ctx: Context & { harnessConversationExecution: ConversationExecutionPort }) {}

  private change(sessionId: string) {
    this.ctx.emit('background/changed', sessionId);
  }

  private history(id: string, query?: PluginRecordQuery) {
    return this.ctx.harnessSessions.pluginRecords<Work>(id, namespace, query).map(({ data }) => data);
  }

  private notice(sessionId: string, id: string, name: string, message: string, key: string) {
    if (this.ctx.fiber.signal.aborted || this.ctx.harnessTasks.sealed) return;
    try {
      this.ctx.harnessConversationExecution.send(sessionId, {
        message: name + ': ' + message,
        messageId: id + ':' + key,
        mode: 'queue',
        origin: {
          source: 'task',
          taskId: id,
          label: key === 'settled' ? 'Background task finished' : 'Background task report',
        },
      });
    } catch (error) {
      if (!(error instanceof DomainError && ['not_found', 'conflict', 'unavailable'].includes(error.code)))
        this.ctx.logger.error('Could not deliver background notification ' + id, error);
    }
  }

  private notify(id: string, work: Pick<Work, 'id' | 'name' | 'state' | 'error'> & { result?: unknown }) {
    const description = JSON.stringify(work.result ?? work.error ?? null).slice(0, 4200);
    this.notice(id, work.id, work.name, work.state + ' ' + description, 'settled');
  }

  start(sessionId: string, name: string, args: Record<string, unknown>, callId: string) {
    const { harnessTasks: tasks, harnessSessions: sessions } = this.ctx;
    sessions.assertAvailable(sessionId);
    const provider = this.ctx.harnessProfileScopes.context(`session:${sessionId}`);
    const tool = provider.harnessTools
      .list({ resourceId: sessionId, scope: sessions.scope(sessionId) })
      .find((candidate) => candidate.name === name);
    if (!tool?.tags?.includes('background'))
      throw new Error('Tool does not support background execution: ' + name);
    const argumentsSnapshot = structuredClone(args);
    const prepared = prepareTool(tool, argumentsSnapshot);
    const log = sessions.log(sessionId);
    const output = new WorkOutputRing();
    let reports = 0;
    let progress: ToolUpdate | undefined;
    const handle = tasks.start(
      {
        owner: 'background:' + sessionId,
        provider: tool.binding.provider,
        signal: AbortSignal.any([tool.binding.signal, this.ctx.fiber.signal]),
        onEvent: ({ task }) => {
          if (!terminal(task.state) && this.active.has(task.id)) this.change(sessionId);
        },
      },
      (task) => {
        sessions.assertAvailable(sessionId);
        return executePreparedTool(prepared, callId, {
          signal: task.signal,
          update: (update) => {
            progress = update;
            this.change(sessionId);
          },
          write: (text, channel = 'log') => {
            output.write(text, channel);
            this.change(sessionId);
          },
          report: (message) => this.notice(sessionId, task.id, name, message, 'report:' + ++reports),
          waitFor: async (id, signal) => {
            await task.waitFor(id, signal);
          },
        });
      },
    );
    const input = {
      id: handle.id,
      tool: name,
      name: tool.label ?? name,
      arguments: argumentsSnapshot,
    };
    const saveWork = (work: Work) => save(log, namespace, input.id, work);
    const snapshot = (): Work => {
      const { id: _, owner: _owner, lane: _lane, ...state } = handle.snapshot();
      return {
        ...input,
        ...state,
        startedAt: state.startedAt ?? null,
        finishedAt: state.finishedAt ?? null,
        error: state.error ?? null,
        outputCursor: output.cursor,
        progress: progress ?? null,
        result: null,
      };
    };
    const settle = (result?: ToolResult) => {
      const work = snapshot();
      work.progress = null;
      if (result) work.result = projectResult(result);
      if (output.cursor) save(log, outputNamespace, input.id, output.read());
      saveWork(work);
      this.notify(sessionId, work);
      return work;
    };
    try {
      saveWork(snapshot());
    } catch (error) {
      handle.cancel(error);
      throw error;
    }
    const settlement = handle.result
      .then(settle, () => settle())
      .finally(() => {
        this.active.delete(input.id);
        this.change(sessionId);
      });
    this.active.set(input.id, { sessionId, snapshot, handle, output, settlement });
    void settlement.catch((error) =>
      this.ctx.logger.error('Could not save background work ' + input.id, error),
    );
    this.change(sessionId);
    return { workId: input.id, state: 'accepted' };
  }

  list(sessionId: string) {
    this.ctx.harnessSessions.assertAvailable(sessionId);
    const live = [...this.active.values()]
      .filter((entry) => entry.sessionId === sessionId)
      .map((entry) => entry.snapshot())
      .filter(({ state }) => !terminal(state));
    const active = new Set(live.map(({ id }) => id));
    const history = this.history(sessionId, { limit: 50 + live.length }).filter(({ id }) => !active.has(id));
    return [...live.reverse(), ...history.slice(-50).reverse()];
  }

  private find(sessionId: string, id: string) {
    const candidate = this.active.get(id);
    const live = candidate?.sessionId === sessionId ? candidate : undefined;
    const snapshot = live?.snapshot();
    if (snapshot && !terminal(snapshot.state)) return { live, work: snapshot };
    this.ctx.harnessSessions.assertAvailable(sessionId);
    const [work] = this.history(sessionId, { key: id });
    if (!work) throw new DomainError('not_found', 'Background work not found');
    return { work, live };
  }

  status(sessionId: string, id: string) {
    return this.find(sessionId, id).work;
  }

  output(sessionId: string, id: string, cursor?: number) {
    const { live, work } = this.find(sessionId, id);
    if (live) return live.output.read(cursor);
    if (!work.outputCursor) return readWorkOutput(emptyOutput, cursor);
    const [entry] = this.ctx.harnessSessions.pluginRecords<WorkOutput>(sessionId, outputNamespace, {
      key: id,
    });
    if (!entry) throw new Error('Missing stored background output');
    return readWorkOutput(entry.data, cursor);
  }

  cancel(sessionId: string, id: string) {
    return this.find(sessionId, id).live?.handle.cancel() ?? false;
  }

  async wait(sessionId: string, id: string, context: ToolContext) {
    const { live, work } = this.find(sessionId, id);
    if (!live) {
      if (!terminal(work.state)) throw new Error('Background work settlement could not be saved');
      return work;
    }
    if (context.waitFor && !terminal(live.handle.snapshot().state)) await context.waitFor(live.handle.id);
    return waitFor(live.settlement, context.signal);
  }

  async drain(ids: readonly string[]) {
    const active = [...this.active.values()].filter(({ sessionId }) => ids.includes(sessionId));
    for (const { handle } of active) handle.cancel();
    await Promise.allSettled(active.map(({ settlement }) => settlement));
  }

  async settle() {
    await Promise.allSettled([...this.active.values()].map(({ settlement }) => settlement));
  }

  busy(id: string) {
    return [...this.active.values()].some(({ sessionId }) => sessionId === id);
  }

  recover() {
    const sessions = this.ctx.harnessSessions;
    for (const { id } of sessions.list()) {
      if (sessions.logError(id)) continue;
      for (let work of this.history(id)) {
        if (this.active.has(work.id)) continue;
        if (!terminal(work.state)) {
          work = {
            ...work,
            state: 'interrupted',
            finishedAt: new Date().toISOString(),
            error: 'Background work interrupted before settlement was recorded',
          };
          save(sessions.log(id), namespace, work.id, work);
        }
        if (!this.ctx.harnessConversationExecution.hasInbox(id, work.id + ':settled')) this.notify(id, work);
      }
    }
  }
}

function projectResult({ content, summary, state, details, detailKeys }: ToolResult) {
  return {
    content:
      typeof summary === 'string'
        ? [summary.slice(0, 4000)]
        : content.flatMap((part) => (part.type === 'text' ? [part.text.slice(0, 4000)] : [])),
    toolState: state,
    details: Object.fromEntries(Object.entries(details ?? {}).filter(([key]) => detailKeys?.includes(key))),
  };
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessBackground: Pick<Background, 'list' | 'output' | 'cancel'>;
  }
  interface Events {
    'background/changed'(sessionId: string): void;
  }
}
