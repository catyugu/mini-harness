import { isTextImageContent, toolResultStates } from '@mini-harness/llm/api';
import { Check } from 'typebox/value';
import { denied, type ResolvedTool, type ToolInvocation, type ToolResult } from './api.ts';

export function toolAvailable(tool: ResolvedTool) {
  return tool.binding.available();
}

export type PreparedTool = { tool: ResolvedTool; args: Record<string, unknown> };

export function prepareTool(
  tool: ResolvedTool,
  args: Record<string, unknown>,
): PreparedTool | { rejection: string } {
  if (!toolAvailable(tool)) return { rejection: 'Tool is no longer available: ' + tool.name };
  if (!Check(tool.parameters, args))
    return { rejection: 'Invalid arguments for ' + tool.name + ': Schema mismatch' };
  return { tool, args };
}

/** Execute validated work in an already admitted provider Fiber. */
export async function executePreparedTool(
  { tool, args }: PreparedTool,
  callId: string,
  options: ToolInvocation & { signal: AbortSignal },
): Promise<ToolResult> {
  const { signal, update, write, waitFor, ...metadata } = options;
  const denial = () => {
    signal.throwIfAborted();
    if (!toolAvailable(tool)) throw new Error('Tool is no longer available: ' + tool.name);
    if (!tool.binding.allowed()) return denied('Tool denied by conversation policy: ' + tool.name);
  };
  const result =
    denial() ??
    (await tool.execute(args, {
      callId,
      ...metadata,
      signal,
      denial,
      waitFor: waitFor && ((id) => waitFor(id, signal)),
      update: ({ content, details = {} }) => update?.({ content, details }),
      write: write ?? (() => {}),
    }));
  if (!result || !toolResultStates.includes(result.state) || !isTextImageContent(result.content))
    throw new Error('Invalid result from tool: ' + tool.name);
  const { content, state, summary, detailKeys = [], details = {}, elapsedMs } = result;
  return { content, state, summary, detailKeys, details, elapsedMs };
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

export function runTool(
  tool: ResolvedTool,
  callId: string,
  args: Record<string, unknown>,
  options: ToolInvocation = {},
) {
  const prepared = prepareTool(tool, args);
  if ('rejection' in prepared) throw new Error(prepared.rejection);
  return invokeTool(prepared, callId, options);
}
