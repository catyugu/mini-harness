import test from 'node:test';
import assert from 'node:assert/strict';
import { waitFor } from '@mini-harness/abort-wait';
import { fixture } from '@mini-harness/test-support';

test('HTTP shutdown cancels active requests and closes projection streams', { timeout: 15000 }, async (t) => {
  const { app, base, headers } = await fixture(t);
  const entered = Promise.withResolvers<void>();
  const release = app.runtime.ctx.harnessRoutes.raw('GET', '/api/fixture-pending', async ({ signal }) => {
    const cancelled = new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true }),
    );
    entered.resolve();
    await cancelled;
  });
  t.after(release);
  const response = await fetch(base + '/api/changes', { headers });
  assert.equal(response.status, 200);
  if (!response.body) throw new Error('No streaming response body');
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.equal(first.done, false, 'the initial snapshot arrives on an open stream');

  try {
    const pending = fetch(base + '/api/fixture-pending', { headers });
    await entered.promise;
    const deadline = AbortSignal.timeout(10000);
    const stopping = app.close();
    const cancelled = await waitFor(pending, deadline);
    assert.equal(cancelled.status, 503);
    assert.equal((await cancelled.json()).code, 'unavailable');
    await waitFor(stopping, deadline);
    const tail = await waitFor(reader.read(), deadline);
    assert.equal(tail.done, true, 'the server gracefully terminates the projection stream');
  } finally {
    await reader.cancel().catch(() => {});
  }
});
