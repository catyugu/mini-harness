import type { Context } from '@mini-harness/cordis';
import {
  toolFailure,
  type ResolvedTool,
  type ToolInvocation,
  type ToolUpdate,
  type ToolExecutionFact,
} from './index.ts';
import { runBatch, type TaskJob } from './batch.ts';
import { invokeTool, prepareTool, type PreparedTool } from './invocation.ts';
export { runTool } from './invocation.ts';
import type { ToolCallPart } from '@mini-harness/llm';

type Deliver = (result: ToolExecutionFact, signal: AbortSignal) => Promise<void>;

export interface ToolExecution {
  readonly signal: AbortSignal;
  readonly executionId?: string;
  waitFor?: ToolInvocation['waitFor'];
  /** Decides whether to start the call. A rejection still produces a model-visible result. */
  start?(call: ToolCallPart): { state: 'skipped' | 'denied'; reason: string } | undefined;
  update?(call: ToolCallPart, result: ToolUpdate): void;
  write?(call: ToolCallPart, text: string, channel: string): void;
  /** Bind this call to its selected tool before invocation. */
  bind(call: ToolCallPart, tool: ResolvedTool | undefined): Deliver;
}

export interface ToolJob extends TaskJob {
  readonly call: ToolCallPart;
  /** Skip the call without invoking the selected tool. */
  skip(reason: string, signal: AbortSignal): Promise<void>;
}

/** Schedule bound calls or skip them; drain started jobs before returning. */
export type ToolScheduler = (jobs: Iterable<ToolJob>, signal: AbortSignal) => Promise<void>;

export const scheduleTools: ToolScheduler = (jobs, signal) => runBatch(jobs, { signal, limit: 16 });

/** Own invocation and settlement identity independently of the selected scheduler. */
export async function executeToolCalls(
  calls: readonly ToolCallPart[],
  tools: ReadonlyMap<string, ResolvedTool>,
  execution: ToolExecution,
  scheduler: ToolScheduler,
): Promise<void> {
  const { signal } = execution;
  const pending = new Map<string, 'ready' | 'running'>(calls.map(({ id }) => [id, 'ready']));
  function* jobs(): Iterable<ToolJob> {
    for (const call of calls) {
      const tool = tools.get(call.name);
      let prepared: PreparedTool | string;
      let parallel = false;
      try {
        if (call.argumentsError) prepared = 'Invalid arguments for ' + call.name + ': ' + call.argumentsError;
        else if (!tool) prepared = 'Tool is no longer available: ' + call.name;
        else {
          prepared = prepareTool(tool, call.arguments);
          if (typeof prepared !== 'string') parallel = tool.isConcurrencySafe?.(prepared.args) ?? false;
        }
      } catch (error) {
        prepared = error instanceof Error ? error.message : String(error);
      }
      const deliver = execution.bind(call, typeof prepared === 'string' ? undefined : prepared.tool);
      const admit = () => {
        if (pending.get(call.id) !== 'ready') throw new Error('Tool call already started: ' + call.id);
        pending.set(call.id, 'running');
      };
      const settle = async (result: ToolExecutionFact, workSignal: AbortSignal) => {
        await deliver(result, workSignal);
        pending.delete(call.id);
      };
      yield {
        call,
        parallel,
        async run(batchSignal) {
          admit();
          const skipped = execution.start?.(call);
          await settle(
            skipped
              ? toolFailure(call, skipped.reason, skipped.state)
              : await executeTool(call, prepared, execution, batchSignal),
            batchSignal,
          );
        },
        async skip(reason, workSignal) {
          admit();
          await settle(toolFailure(call, reason, 'skipped'), workSignal);
        },
      };
    }
  }
  await scheduler(jobs(), signal);
  if (!signal.aborted && pending.size)
    throw new Error('Tool scheduler omitted results: ' + [...pending.keys()].join(', '));
}

async function executeTool(
  call: ToolCallPart,
  prepared: PreparedTool | string,
  execution: ToolExecution,
  signal: AbortSignal,
): Promise<ToolExecutionFact> {
  if (signal.aborted)
    return toolFailure(
      call,
      signal.reason instanceof Error ? signal.reason.message : String(signal.reason),
      'skipped',
    );
  const start = performance.now();
  if (typeof prepared === 'string')
    return { ...toolFailure(call, prepared), elapsedMs: performance.now() - start };
  try {
    const result = await invokeTool(prepared, call.id, {
      signal,
      ...(execution.executionId === undefined ? {} : { executionId: execution.executionId }),
      ...(execution.waitFor === undefined ? {} : { waitFor: execution.waitFor }),
      update: (update) => execution.update?.(call, update),
      write: (text, channel = 'output') => execution.write?.(call, text, channel),
    });
    return {
      ...result,
      toolCallId: call.id,
      toolName: call.name,
      timestamp: Date.now(),
      elapsedMs: result.elapsedMs ?? performance.now() - start,
    };
  } catch (error) {
    const cancelled =
      (signal.aborted && error === signal.reason) || (error instanceof Error && error.name === 'AbortError');
    return {
      ...toolFailure(
        call,
        error instanceof Error ? error.message : String(error),
        cancelled ? 'cancelled' : 'error',
      ),
      elapsedMs: performance.now() - start,
    };
  }
}

declare module '@mini-harness/cordis' {
  interface Context {
    harnessToolScheduler: ToolScheduler;
  }
}

export default {
  provide: ['harnessToolScheduler'],
  apply(ctx: Context) {
    ctx.provide('harnessToolScheduler', scheduleTools);
  },
};
