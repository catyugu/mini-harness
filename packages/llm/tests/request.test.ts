import assert from 'node:assert/strict';
import test from 'node:test';
import { requestModel } from '../src/request.ts';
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
  const options = {
    onRequest() {
      requests++;
      return (metrics: ModelAttemptMetrics) => attempts.push(metrics);
    },
  };

  assert.equal((await requestModel(binding, request(AbortSignal.abort()), options)).stopReason, 'aborted');
  assert.equal(requests, 0);
  assert.equal(attempts.length, 0);
  assert.equal((await requestModel(binding, request(controller.signal), options)).stopReason, 'aborted');
  assert.equal(requests, 1);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].usage, undefined);
});

test('a retry reports both attempts under one request version', async () => {
  let requests = 0;
  let streams = 0;
  const attempts: ModelAttemptMetrics[] = [];
  const binding: Pick<ModelBinding, 'stream'> = {
    async stream(_request, emit) {
      const message: NativeAssistantMessage =
        ++streams === 1
          ? {
              ...answer,
              stopReason: 'error',
              errorKind: 'transient',
              errorMessage: 'Temporarily unavailable',
            }
          : answer;
      emit({ type: 'done', message });
    },
  };
  const result = await requestModel(binding, request(new AbortController().signal), {
    onRequest() {
      requests++;
      return (metrics) => attempts.push(metrics);
    },
    retry: () => 0,
  });
  assert.equal(result.stopReason, 'stop');
  assert.equal(requests, 1);
  assert.equal(streams, 2);
  assert.deepEqual(
    attempts.map(({ usage }) => usage),
    [answer.usage, answer.usage],
  );
});
