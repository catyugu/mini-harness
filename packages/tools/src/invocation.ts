import { isTextImageContent, toolResultStates } from '@mini-harness/llm/api';
import { Check } from 'typebox/value';
import { ToolDenied, type ResolvedTool, type ToolInvocation, type ToolResult } from './index.ts';

export interface PreparedTool {
  tool: ResolvedTool;
  args: Record<string, unknown>;
}

export function prepareTool(tool: ResolvedTool, args: Record<string, unknown>): PreparedTool | string {
  if (!tool.binding.available()) return 'Tool is no longer available: ' + tool.name;
  if (!Check(tool.parameters, args)) return 'Invalid arguments for ' + tool.name + ': Schema mismatch';
  return { tool, args };
}

/** Execute validated work in an already admitted provider Fiber. */
export async function executePreparedTool(
  { tool, args }: PreparedTool,
  callId: string,
  options: ToolInvocation & { signal: AbortSignal },
): Promise<ToolResult> {
  const { signal, update, write, waitFor, ...metadata } = options;
  const assertAllowed = () => {
    signal.throwIfAborted();
    if (!tool.binding.available()) throw new Error('Tool is no longer available: ' + tool.name);
    if (!tool.binding.allowed()) throw new ToolDenied('Tool denied by conversation policy: ' + tool.name);
  };
  let result: ToolResult;
  try {
    assertAllowed();
    result = await tool.execute(args, {
      callId,
      ...metadata,
      signal,
      assertAllowed,
      ...(waitFor
        ? {
            waitFor: (id: string, cancellation?: AbortSignal) =>
              waitFor(id, cancellation ? AbortSignal.any([signal, cancellation]) : signal),
          }
        : {}),
      update: update ?? (() => {}),
      write: write ?? (() => {}),
    });
  } catch (error) {
    if (!(error instanceof ToolDenied)) throw error;
    return { state: 'denied', content: [{ type: 'text', text: error.message }] };
  }
  if (!result || !toolResultStates.includes(result.state) || !isTextImageContent(result.content))
    throw new Error('Invalid result from tool: ' + tool.name);
  return result;
}

export function invokeTool(
  prepared: PreparedTool,
  callId: string,
  options: ToolInvocation = {},
): Promise<ToolResult> {
  const { binding } = prepared.tool;
  const signal = options.signal ? AbortSignal.any([binding.signal, options.signal]) : binding.signal;
  // Preserve a tool's observed result when cancellation races its return.
  let completed: ToolResult | undefined;
  return binding.provider.fiber
    .run(async (signal) => {
      completed = await executePreparedTool(prepared, callId, { ...options, signal });
      return completed;
    }, signal)
    .catch((error) => {
      if (completed) return completed;
      throw error;
    });
}

export async function runTool(
  tool: ResolvedTool,
  callId: string,
  args: Record<string, unknown>,
  options: ToolInvocation = {},
) {
  const prepared = prepareTool(tool, args);
  if (typeof prepared === 'string') throw new Error(prepared);
  return invokeTool(prepared, callId, options);
}
