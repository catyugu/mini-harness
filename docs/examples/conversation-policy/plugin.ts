import { defineConfig } from 'mini-harness/configuration';
import type { Context } from 'mini-harness/cordis';
import type { StepContext } from 'mini-harness/conversation-execution/events';
import type { NativeMessage } from 'mini-harness/llm';
import type { ToolDefinition } from 'mini-harness/tools';

export const Config = defineConfig({
  type: 'object',
  properties: { mode: { enum: ['read-only', 'standard'], default: 'read-only' } },
  additionalProperties: false,
});

export const metadata = {
  publicConfig: ['mode'],
  title: 'Example conversation policy',
  description: 'A model-context contribution and a replaceable tool policy',
  browser: 'web.js',
};

export const provide = ['harnessToolPolicy'];

export function apply(ctx: Context) {
  ctx.provide('harnessToolPolicy', (_sessionId: string, tool: Pick<ToolDefinition, 'tags'>) => {
    const { mode } = ctx.fiber.effectiveConfig as { mode: string };
    return mode === 'standard' || tool.tags?.includes('readOnly') === true;
  });
  ctx.on('runs/project-messages', (messages: NativeMessage[], { signal }: StepContext) => {
    signal.throwIfAborted();
    return [
      { role: 'user', content: [{ type: 'text', text: 'Installed context policy' }], timestamp: 0 },
      ...messages,
    ];
  });
}
