import { fixture } from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';

test(
  'unloading a streaming adapter closes the iterator before its resources',
  { timeout: 5000 },
  async (t) => {
    const { app } = await fixture(t);
    const ctx = app.runtime.ctx;

    const { promise: cleaning, resolve: enterCleanup } = Promise.withResolvers<void>();
    const { promise: hold, resolve: releaseCleanup } = Promise.withResolvers<void>();
    let released = false;
    const model = { provider: 'stream-lifetime', id: 'test' };
    const fiber = ctx.inject(['harnessModels'], (plugin) => {
      plugin.effect(() => () => {
        released = true;
      });
      plugin.harnessModels.register(
        {
          list: () => [{ ...model, name: model.id, configured: true, thinkingLevels: [], input: ['text'] }],
          resolve: (choice) =>
            choice.provider === model.provider && choice.id === model.id
              ? {
                  model,
                  capabilities: {
                    id: model.id,
                    name: model.id,
                    input: ['text'],
                    contextWindow: 8192,
                    maxTokens: 1024,
                    thinkingLevels: [],
                  },
                }
              : undefined,
        },
        {
          async *stream({ signal }) {
            try {
              yield { type: 'text-delta', text: 'partial' };
              signal.throwIfAborted();
              await new Promise<void>((_, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
              });
            } finally {
              enterCleanup();
              await hold;
            }
          },
        },
      );
    });
    await fiber;

    const { promise: firstEvent, resolve: received } = Promise.withResolvers<unknown>();
    const binding = ctx.harnessModels.resolve(model);
    assert.ok(binding);
    const settled = assert.rejects(
      binding.stream(
        { model, messages: [], systemPrompt: '', signal: new AbortController().signal },
        received,
      ),
      { name: 'AbortError' },
    );
    assert.deepEqual(await firstEvent, { type: 'text-delta', text: 'partial' });
    const unloading = fiber.dispose();
    try {
      await cleaning;
      assert.equal(released, false);
    } finally {
      releaseCleanup();
    }
    await unloading;
    assert.equal(released, true);
    await settled;
  },
);
