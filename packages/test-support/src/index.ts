import { Context, type Plugin } from '@mini-harness/cordis';
import type { ResolvedTool } from '@mini-harness/tools';

/** Compose just the requested plugins. The callback borrows the root until it settles. */
export async function withTestContext<T>(
  plugins: readonly Plugin[],
  run: (ctx: Context) => Promise<T> | T,
): Promise<T> {
  const ctx = new Context();
  try {
    for (const plugin of plugins) await ctx.plugin(plugin);
    return await run(ctx);
  } finally {
    await ctx.fiber.dispose();
  }
}

/** Select a real binding from the caller’s scoped tool list. */
export function selectTool(tools: readonly ResolvedTool[], name: string) {
  const tool = tools.find((tool) => tool.name === name);
  if (!tool) throw new Error('Tool not available: ' + name);
  return tool;
}
