import { ConfigSchema } from './shared.ts';
import { defineConfig } from '@catyugu/mini-harness/platform/config';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { StepContext } from '@catyugu/mini-harness/conversation';
import type { NativeMessage } from '@catyugu/mini-harness/llm';
import type { ToolDefinition } from '@catyugu/mini-harness/tools';

export const Config = defineConfig(ConfigSchema);

export const metadata = {
  browser: { manifest: './browser/manifest.json', entry: 'web.tsx' },
  title: 'Example conversation policy',
  description: 'A model-context contribution and a replaceable tool policy',
};

export const provide = ['harnessToolPolicy'];

export function apply(ctx: Context) {
  ctx.provide('harnessToolPolicy', (_sessionId: string, tool: Pick<ToolDefinition, 'access'>) => {
    const { mode } = ctx.fiber.effectiveConfig as { mode: string };
    return mode === 'standard' || tool.access === 'always';
  });
  ctx.on('runs/project-messages', (messages: NativeMessage[], { signal }: StepContext) => {
    signal.throwIfAborted();
    return [
      { role: 'user', content: [{ type: 'text', text: 'Installed context policy' }], timestamp: 0 },
      ...messages,
    ];
  });
}
