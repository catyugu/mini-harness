import { contributeFrontend } from '@mini-harness/platform/modules';
import { assistantFailed, validateNativeMessage, type ToolCallPart } from '@mini-harness/llm';
import type { AgentEvent, AgentPort, AgentRun } from './index.ts';
import { validateToolExecutionFact } from '@mini-harness/tools';
import { requestModel } from '@mini-harness/llm/request';
import { ConfigSchema } from './config.ts';
import { defineConfig } from '@mini-harness/platform/config';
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
      const { executeTools, execution } = step;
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

      if (calls.length) {
        const pending = new Map(calls.map((call) => [call.id, call]));
        await executeTools(calls, step.tools, {
          ...execution,
          signal,
          async deliver(result, workSignal) {
            const call = pending.get(result.toolCallId);
            if (!call || call.name !== result.toolName)
              throw new Error('Unmatched tool executor result: ' + result.toolCallId);
            validateToolExecutionFact(result);
            if (
              result.origin !== 'executor' &&
              (result.origin !== 'invocation' || !step.tools.has(call.name))
            )
              throw new Error('Invalid tool settlement origin: ' + call.id);
            pending.delete(call.id);
            await execution.deliver(result, workSignal);
          },
        });
        signal.throwIfAborted();
        if (pending.size) throw new Error('Tool executor omitted results: ' + [...pending.keys()].join(', '));
      }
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
    contributeFrontend(ctx, 'browser', '@catyugu/mini-harness/agent/frontend/browser');
    ctx.provide(
      'harnessAgent',
      new AgentLoop(() => (ctx.fiber.effectiveConfig as { maxTurns: number }).maxTurns),
    );
  },
} satisfies Plugin.Object;
