import type { Context } from 'mini-harness/cordis';
import { type ResolvedTool, type ToolInvocation, type ToolUpdate } from './api.ts';
import { runBatch } from './batch.ts';
import { invokeTool, prepareTool, type PreparedTool } from './invocation.ts';
export { runTool } from './invocation.ts';
import type {
  LlmRequest,
  NativeAssistantMessage,
  NativeToolMessage,
  ToolCallPart,
  ToolResultState,
} from '@mini-harness/llm/api';
import type { ToolSchema } from '@mini-harness/llm/vocabulary';

export interface ToolTurn {
  readonly model: LlmRequest['model'];
  readonly turn: number;
  readonly signal: AbortSignal;
}

export interface ToolExecution {
  readonly signal: AbortSignal;
  readonly executionId?: string;
  waitFor?: ToolInvocation['waitFor'];
  /** Decides whether to start the call. A rejection still produces a model-visible result. */
  start?(call: ToolCallPart): { state: 'skipped' | 'denied'; reason: string } | undefined;
  update?(call: ToolCallPart, result: ToolUpdate): void;
  write?(call: ToolCallPart, text: string, channel: string): void;
  deliver(result: NativeToolMessage, signal: AbortSignal): Promise<void>;
}

export interface ToolProtocol {
  present(
    systemPrompt: string,
    tools: readonly ToolSchema[],
    context: ToolTurn,
  ): Pick<LlmRequest, 'systemPrompt' | 'tools'>;
  interpret(message: NativeAssistantMessage, context: ToolTurn): NativeAssistantMessage;
}

export type ToolExecutor = (
  calls: readonly ToolCallPart[],
  tools: ReadonlyMap<string, ResolvedTool>,
  execution: ToolExecution,
) => Promise<void>;

const parallelLimit = 16;

export const executeTools: ToolExecutor = async (calls, tools, execution) => {
  const { signal } = execution;
  function* jobs() {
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
      yield {
        parallel,
        async run(batchSignal: AbortSignal) {
          const skipped = execution.start?.(call);
          const result = skipped
            ? toolFailure(call, skipped.reason, skipped.state)
            : await executeTool(call, prepared, execution, batchSignal);
          await execution.deliver(result, batchSignal);
        },
      };
    }
  }
  await runBatch(jobs(), { signal, limit: parallelLimit });
};

export const toolFailure = (
  call: Pick<ToolCallPart, 'name' | 'id'>,
  reason: string,
  state: Exclude<ToolResultState, 'finished'> = 'error',
): NativeToolMessage => ({
  role: 'toolResult',
  toolCallId: call.id,
  toolName: call.name,
  content: [{ type: 'text', text: reason }],
  state,
  timestamp: Date.now(),
});

async function executeTool(
  call: ToolCallPart,
  prepared: PreparedTool | string,
  execution: ToolExecution,
  signal: AbortSignal,
): Promise<NativeToolMessage> {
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
      role: 'toolResult',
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

declare module 'mini-harness/cordis' {
  interface Context {
    harnessToolExecutor: ToolExecutor;
    harnessToolProtocol: ToolProtocol;
  }
}

export default {
  provide: ['harnessToolExecutor'],
  apply(ctx: Context) {
    ctx.provide('harnessToolExecutor', executeTools);
  },
};
