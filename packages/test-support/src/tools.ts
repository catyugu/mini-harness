import type { ResolvedTool } from '@mini-harness/tools';

/** Select a real binding from the caller’s scoped tool list. */
export function selectTool(tools: readonly ResolvedTool[], name: string) {
  const tool = tools.find((tool) => tool.name === name);
  if (!tool) throw new Error('Tool not available: ' + name);
  return tool;
}
