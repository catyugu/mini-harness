import assert from 'node:assert/strict';
import test from 'node:test';
import type { LlmRequest, ModelBinding } from '@mini-harness/llm/api';
import { checkpoint, checkpointOutputLimit, nextExchange, splitPoint } from '../src/server/compaction.ts';
import { estimate, totalTokens } from '../src/server/meter.ts';

test('retention includes the complete latest exchange even when it exceeds the minimum', () => {
  const messages = [
    { role: 'user', content: [{ type: 'text', text: 'History' }], timestamp: 0 },
    {
      role: 'assistant',
      stopReason: 'toolUse',
      content: [{ type: 'toolCall', id: 'probe', name: 'probe', arguments: {} }],
      timestamp: 0,
    },
    {
      role: 'toolResult',
      toolCallId: 'probe',
      toolName: 'probe',
      content: [{ type: 'text', text: 'diagnostics '.repeat(1000) }],
      state: 'finished',
      timestamp: 0,
    },
  ] satisfies import('@mini-harness/llm/api').NativeMessage[];
  assert.equal(splitPoint(messages, 10), 1);
  assert.equal(nextExchange(messages, 1), messages.length);
});

test('a segmented checkpoint reserves input for its own previous output', async () => {
  const binding: ModelBinding = {
    model: { provider: 'test', id: 'small-summary' },
    capabilities: {
      id: 'small-summary',
      name: 'Small summary',
      input: ['text'],
      contextWindow: 5500,
      maxTokens: 4000,
      reasoning: false,
    },
    countInputTokens: async (request) => estimate(request),
    async stream() {
      throw new Error('This test executes prepared summary requests directly');
    },
  };
  const request: LlmRequest = {
    model: binding.model,
    systemPrompt: 'Prepare a continuation checkpoint.',
    messages: [],
    signal: new AbortController().signal,
  };
  request.maxTokens = await checkpointOutputLimit(request, binding, () => 1);
  assert.ok(request.maxTokens > 0 && request.maxTokens < binding.capabilities.maxTokens);
  let segments = 0;
  const summary = await checkpoint(
    request,
    binding,
    [{ role: 'user', content: [{ type: 'text', text: 'Prior constraints. '.repeat(3000) }], timestamp: 0 }],
    async (outgoing) => {
      segments++;
      assert.ok(
        outgoing.inputMeasurement &&
          totalTokens(outgoing.inputMeasurement) <= outgoing.inputMeasurement.budget,
      );
      assert.ok(outgoing.maxTokens);
      return {
        role: 'assistant',
        content: [{ type: 'text', text: 'a'.repeat((outgoing.maxTokens - 16) * 4) }],
        timestamp: 0,
        stopReason: 'stop',
      };
    },
    () => 1,
  );
  assert.ok(segments > 1);
  assert.equal(summary.role, 'user');
});
