import type { Context } from '@mini-harness/cordis';
import {
  toolFailure,
  validateToolExecutionFact,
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
  /** Bind delivery to the selected tool, or to a synthetic result without a tool owner. */
  bind(tool: ResolvedTool | undefined): Deliver;
}

export interface ToolJob extends TaskJob {
  readonly call: ToolCallPart;
  /** Settle without invoking the selected tool. */
  deliver: Deliver;
}

/** Schedule bound calls or settle synthetic results; drain started jobs before returning. */
export type ToolExecutor = (jobs: Iterable<ToolJob>, signal: AbortSignal) => Promise<void>;

export const executeTools: ToolExecutor = (jobs, signal) => runBatch(jobs, { signal, limit: 16 });

/** Own invocation and settlement identity independently of the selected scheduler. */
export async function executeToolCalls(
  calls: readonly ToolCallPart[],
  tools: ReadonlyMap<string, ResolvedTool>,
  execution: ToolExecution,
  executor: ToolExecutor,
): Promise<void> {
  const { signal } = execution;
  const pending = new Set(calls.map(({ id }) => id));
  const synthetic = execution.bind(undefined);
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
      const deliver = typeof prepared === 'string' ? synthetic : execution.bind(prepared.tool);
      let started = false;
      const admit = () => {
        if (started) throw new Error('Tool call already started: ' + call.id);
        started = true;
      };
      const settle = async (result: ToolExecutionFact, workSignal: AbortSignal, sink: Deliver) => {
        validateToolExecutionFact(result);
        if (result.toolCallId !== call.id || result.toolName !== call.name)
          throw new Error('Unmatched tool executor result: ' + result.toolCallId);
        await sink(result, workSignal);
        pending.delete(call.id);
      };
      yield {
        call,
        parallel,
        async run(batchSignal) {
          admit();
          const skipped = execution.start?.(call);
          if (skipped) await settle(toolFailure(call, skipped.reason, skipped.state), batchSignal, synthetic);
          else await settle(await executeTool(call, prepared, execution, batchSignal), batchSignal, deliver);
        },
        async deliver(result, workSignal) {
          admit();
          await settle(result, workSignal, synthetic);
        },
      };
    }
  }
  await executor(jobs(), signal);
  signal.throwIfAborted();
  if (pending.size) throw new Error('Tool executor omitted results: ' + [...pending].join(', '));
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
    harnessToolExecutor: ToolExecutor;
  }
}

export default {
  provide: ['harnessToolExecutor'],
  apply(ctx: Context) {
    ctx.provide('harnessToolExecutor', executeTools);
  },
};
