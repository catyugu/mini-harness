import type { Context } from '@catyugu/mini-harness/cordis';
import type { LlmAdapter } from '@catyugu/mini-harness/llm';
import type { ModelChoice, ProviderModel } from '@catyugu/mini-harness/llm/vocabulary';
import type { ModelSource } from '@catyugu/mini-harness/llm';

export const inject = ['harnessModels'];

const choice: ModelChoice = { provider: 'example', id: 'echo' };
const model: ProviderModel = {
  id: choice.id,
  name: 'Example echo',
  input: ['text'],
  contextWindow: 8192,
  maxTokens: 1024,
  reasoning: false,
  thinkingLevels: ['off'],
};
const accepts = (candidate: Readonly<ModelChoice>) =>
  candidate.provider === choice.provider && candidate.id === choice.id;

const source: ModelSource = {
  list: () => [{ ...choice, name: model.name, configured: true, thinkingLevels: ['off'], input: ['text'] }],
  resolve: (candidate) => (accepts(candidate) ? { model: choice, capabilities: model } : undefined),
};

// A deterministic local adapter makes the complete registration example runnable without credentials.
const adapter: LlmAdapter = {
  async *stream(request) {
    request.signal.throwIfAborted();
    const input = [...request.messages].reverse().find((message) => message.role === 'user')?.content;
    const text =
      'Echo: ' + (input ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    yield { type: 'text-delta', text };
    request.signal.throwIfAborted();
    yield {
      type: 'done',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text }],
        provider: choice.provider,
        model: choice.id,
        timestamp: Date.now(),
        stopReason: 'stop',
      },
    };
  },
};

export function apply(ctx: Context) {
  ctx.harnessModels.register(source, adapter);
}
