import assert from 'node:assert/strict';
import test from 'node:test';
import { requestModel } from '../src/request.ts';
import { ModelStreamError } from '../src/api.ts';
import type { LlmRequest, ModelBinding, ModelAttemptMetrics, NativeAssistantMessage } from '../src/api.ts';

function request(signal: AbortSignal): LlmRequest {
  return { model: { provider: 'test', id: 'model' }, systemPrompt: '', messages: [], signal };
}

const answer: NativeAssistantMessage = {
  role: 'assistant',
  content: [],
  stopReason: 'stop',
  timestamp: 0,
  usage: { input: 12, output: 3, cacheRead: 10, cacheWrite: 2, totalTokens: 27 },
};

test('cancellation records metrics only for stream invocations that started', async () => {
  const controller = new AbortController();
  const attempts: ModelAttemptMetrics[] = [];
  let requests = 0;
  const binding: Pick<ModelBinding, 'stream'> = {
    async stream({ signal }) {
      controller.abort();
      signal.throwIfAborted();
    },
  };
  function onRequest() {
    requests++;
    return (metrics: ModelAttemptMetrics) => attempts.push(metrics);
  }

  assert.equal(
    (await requestModel(binding, request(AbortSignal.abort()), { onRequest })).stopReason,
    'aborted',
  );
  assert.equal(requests, 0);
  assert.equal(attempts.length, 0);

  const stoppedBeforeStream = new AbortController();
  const beforeStream = await requestModel(binding, request(stoppedBeforeStream.signal), {
    onRequest() {
      stoppedBeforeStream.abort();
      return onRequest();
    },
  });
  assert.equal(beforeStream.stopReason, 'aborted');
  assert.equal(requests, 1);
  assert.equal(attempts.length, 0);
  assert.equal(controller.signal.aborted, false);

  assert.equal(
    (await requestModel(binding, request(controller.signal), { onRequest })).stopReason,
    'aborted',
  );
  assert.equal(requests, 2);
  assert.equal(attempts.length, 1);
  const [attempt] = attempts;
  assert.ok(attempt);
  assert.equal(attempt.usage, undefined);
});

test('recovery opens a separate request version that owns its retries', async () => {
  const versions: { systemPrompt: string; attempts: ModelAttemptMetrics[] }[] = [];
  const prompts: string[] = [];
  const binding: Pick<ModelBinding, 'stream'> = {
    async stream({ systemPrompt }, emit) {
      prompts.push(systemPrompt);
      const { usage, ...response } = answer;
      let message: NativeAssistantMessage = answer;
      if (prompts.length !== 3) {
        message = {
          ...response,
          stopReason: 'error',
          errorKind: systemPrompt === 'original' ? 'context-overflow' : 'transient',
          ...(systemPrompt !== 'original' && usage ? { usage } : {}),
        };
      }
      emit({ type: 'done', message });
    },
  };
  const result = await requestModel(
    binding,
    { ...request(new AbortController().signal), systemPrompt: 'original' },
    {
      onRequest({ systemPrompt }) {
        const attempts: ModelAttemptMetrics[] = [];
        versions.push({ systemPrompt, attempts });
        return (metrics) => attempts.push(metrics);
      },
      async recover(failed, failure) {
        assert.equal('signal' in failed, false);
        assert.ok(failure.signal);
        return { ...failed, systemPrompt: 'recovered' };
      },
      retry: () => 0,
    },
  );

  assert.equal(result.stopReason, 'stop');
  assert.deepEqual(prompts, ['original', 'recovered', 'recovered']);
  assert.deepEqual(
    versions.map(({ systemPrompt, attempts }) => ({
      systemPrompt,
      usage: attempts.map(({ usage }) => usage),
    })),
    [
      { systemPrompt: 'original', usage: [undefined] },
      { systemPrompt: 'recovered', usage: [answer.usage, answer.usage] },
    ],
  );
});

test('transient failures retry the original request up to five attempts', async () => {
  const original = request(new AbortController().signal);
  let attempts = 0;
  const result = await requestModel(
    {
      async stream(input, emit) {
        assert.deepEqual(input, original);
        attempts++;
        emit({ type: 'done', message: { ...answer, stopReason: 'error', errorKind: 'transient' } });
      },
    },
    original,
    { retry: () => 0 },
  );
  assert.equal(attempts, 5);
  assert.equal(result.stopReason, 'error');
});

test('only adapter failures become failed assistant messages', async () => {
  const input = request(new AbortController().signal);
  const defect = new Error('Consumer defect');
  const failure = await requestModel(
    {
      async stream(_request, emit) {
        emit({ type: 'text-delta', text: 'Partial' });
        throw new ModelStreamError(new Error('Provider failed'), 'transient');
      },
    },
    input,
    {},
  );
  assert.equal(failure.stopReason, 'error');
  assert.equal(failure.errorKind, 'transient');
  assert.deepEqual(failure.content, [{ type: 'text', text: 'Partial' }]);

  await assert.rejects(
    requestModel(
      {
        async stream(_request, emit) {
          emit({ type: 'text-delta', text: 'Partial' });
        },
      },
      input,
      {
        delta() {
          throw defect;
        },
      },
    ),
    (error: unknown) => error === defect,
  );
  await assert.rejects(requestModel({ async stream() {} }, input, {}), /ended without a final message/);
});
