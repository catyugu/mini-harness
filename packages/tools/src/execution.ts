import type { Context } from 'mini-harness/cordis';
import { type ResolvedTool, type ToolInvocation, type ToolResult, type ToolUpdate } from './api.ts';
import { runBatch } from './batch.ts';
import { invokeTool, toolInputIssue } from './invocation.ts';
export { runTool, toolAvailable } from './invocation.ts';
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

function prepare(call: ToolCallPart, tool: ResolvedTool | undefined) {
  if (call.argumentsError) return 'Invalid arguments for ' + call.name + ': ' + call.argumentsError;
  if (!tool) return 'Tool is no longer available: ' + call.name;
  try {
    const issue = toolInputIssue(tool, call.arguments);
    if (issue !== undefined) return issue;
    return { tool, parallel: tool.isConcurrencySafe?.(call.arguments) ?? false };
  } catch (error) {
    // Plugin-defined admission and concurrency checks can fail independently of the batch.
    return error instanceof Error ? error.message : String(error);
  }
}

export const executeTools: ToolExecutor = async (calls, tools, execution) => {
  const { signal } = execution;
  function* jobs() {
    for (const call of calls) {
      const prepared = prepare(call, tools.get(call.name));
      yield {
        parallel: typeof prepared !== 'string' && prepared.parallel,
        async run(batchSignal: AbortSignal) {
          const rejection = execution.start?.(call);
          const result = rejection
            ? toolFailure(call, rejection.reason, rejection.state)
            : typeof prepared === 'string'
              ? toolFailure(call, prepared)
              : await executeTool(
                  call,
                  (signal) =>
                    invokeTool({ tool: prepared.tool, args: call.arguments }, call.id, {
                      signal,
                      ...(execution.executionId === undefined ? {} : { executionId: execution.executionId }),
                      ...(execution.waitFor === undefined ? {} : { waitFor: execution.waitFor }),
                      update: (update) => execution.update?.(call, update),
                      write: (text, channel = 'output') => execution.write?.(call, text, channel),
                    }),
                  batchSignal,
                );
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
  invoke: (signal: AbortSignal) => Promise<ToolResult>,
  signal: AbortSignal,
): Promise<NativeToolMessage> {
  if (signal.aborted)
    return toolFailure(
      call,
      signal.reason instanceof Error ? signal.reason.message : String(signal.reason),
      'skipped',
    );
  const start = performance.now();
  try {
    const result = await invoke(signal);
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
