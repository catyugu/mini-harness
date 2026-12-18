import { contributeFrontend } from '@mini-harness/frontend-contribution';
import { assistantFailed, validateNativeMessage, type ToolCallPart } from '@mini-harness/llm';
import type { AgentEvent, AgentPort, AgentRun } from '@mini-harness/agent';
import { executeToolCalls } from '@mini-harness/tool-execution';
import { requestModel } from '@mini-harness/model-request';
import { ConfigSchema } from './config.ts';
import { defineConfig } from '@mini-harness/config-schema';
import type { Plugin } from '@mini-harness/cordis';

class AgentLoop implements AgentPort {
  constructor(private readonly limit: () => number) {}

  async run(input: AgentRun) {
    const { signal } = input;
    const maxTurns = this.limit();
    const knownCalls = new Set<string>();
    for (let turn = 1; turn <= maxTurns; turn++) {
      signal.throwIfAborted();
      let step = await input.prepare(turn);
      input.onEvent?.({ type: 'assistant-start' });
      const original = await requestModel(
        step.binding,
        { ...step.request, signal },
        {
          onRequest(snapshot, toolCallIds) {
            for (const id of toolCallIds) knownCalls.add(id);
            return step.onRequest?.(snapshot, toolCallIds);
          },
          delta: (text) => input.onEvent?.({ type: 'delta', text }),
          thinking: (text) => input.onEvent?.({ type: 'thinking', text }),
          ...(input.retry ? { retry: input.retry } : {}),
          async recover(request, failure) {
            const next = await step.recover?.(request, failure);
            if (!next) return;
            step = { ...step, request: next };
            input.onEvent?.({ type: 'assistant-start' });
            return next;
          },
        },
      );
      const { scheduleTools, execution } = step;
      let result = original;
      let diagnostic: Extract<AgentEvent, { type: 'assistant' }>['diagnostic'];
      const calls = result.content.filter((part): part is ToolCallPart => part.type === 'toolCall');
      for (const { id } of calls) {
        if (typeof id !== 'string' || !id || id.length > 256 || knownCalls.has(id)) {
          diagnostic = { code: 'invalid-tool-calls', message: result };
          result = {
            ...result,
            content: result.content.filter((part) => part.type !== 'toolCall'),
            stopReason: 'error',
            errorMessage: 'The model returned duplicate or invalid tool call IDs; no tools were executed.',
          };
          break;
        }
        knownCalls.add(id);
      }
      validateNativeMessage(result);
      input.onEvent?.({ type: 'assistant', message: result, ...(diagnostic ? { diagnostic } : {}) });
      if (assistantFailed(result)) {
        signal.throwIfAborted();
        throw new Error(result.errorMessage || 'Model request failed');
      }

      if (calls.length) await executeToolCalls(calls, step.tools, { ...execution, signal }, scheduleTools);
      signal.throwIfAborted();
      const receivedInput = await input.afterTurn?.();
      if (!receivedInput && !calls.length) return result;
    }
    throw new Error('Agent reached the configured turn limit (' + maxTurns + ')');
  }
}

const Config = defineConfig(ConfigSchema);

export default {
  Config,
  provide: ['harnessAgent'],
  apply(ctx) {
    ctx.on('internal/update', () => {});
    contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/turn-agent/frontend/browser');
    ctx.provide(
      'harnessAgent',
      new AgentLoop(() => (ctx.fiber.effectiveConfig as { maxTurns: number }).maxTurns),
    );
  },
} satisfies Plugin.Object;
