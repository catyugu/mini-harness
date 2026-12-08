import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../support/api-fixture.ts';

test('HTTP shutdown cancels active requests and closes projection streams', { timeout: 15000 }, async (t) => {
  const { app, base, headers } = await fixture(t);
  const entered = Promise.withResolvers<void>();
  const release = app.runtime.ctx.harnessRoutes.register(
    'GET',
    '/api/fixture-pending',
    async ({ signal }) => {
      const cancelled = new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      entered.resolve();
      await cancelled;
    },
  );
  t.after(release);
  const response = await fetch(base + '/api/changes', { headers });
  assert.equal(response.status, 200);
  if (!response.body) throw new Error('No streaming response body');
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.equal(first.done, false, 'the initial snapshot arrives on an open stream');

  let alarm: NodeJS.Timeout;
  const bounded = <T>(promise: Promise<T>): Promise<T> =>
    Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        alarm = setTimeout(() => reject(new Error('Projection stream held the server open')), 10000);
        alarm.unref();
      }),
    ]).finally(() => clearTimeout(alarm));

  try {
    const pending = fetch(base + '/api/fixture-pending', { headers });
    await bounded(entered.promise);
    const stopping = app.close();
    const cancelled = await bounded(pending);
    assert.equal(cancelled.status, 503);
    assert.equal((await cancelled.json()).code, 'unavailable');
    await bounded(stopping);
    const tail = await bounded(reader.read());
    assert.equal(tail.done, true, 'the server gracefully terminates the projection stream');
  } finally {
    await reader.cancel().catch(() => {});
  }
});

test(
  'unloading conversation routes disconnects replay without cancelling the run',
  { timeout: 15000 },
  async (t) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const { app, request, base, headers, finish } = await fixture(t, async () => {
      entered.resolve();
      await release.promise;
      return 'Finished';
    });
    try {
      const { id } = await app.runtime.ctx.harnessSessions.create();
      await request('/sessions/' + id + '/runs', 'POST', { message: 'Wait', target: { leafId: null } });
      await entered.promise;
      const run = app.runtime.ctx.harnessConversationExecution.info(id);
      assert.ok(run);
      const response = await fetch(base + '/api/sessions/' + id + '/events?run=' + run.id, { headers });
      assert.equal(response.status, 200);
      assert.ok(response.body);
      const reader = response.body.getReader();
      try {
        assert.equal((await reader.read()).done, false);
        await app.runtime.configuration.update({
          plugins: [{ id: 'conversation-services', disabled: true }],
        });
        while (!(await reader.read()).done) {}
        assert.equal(app.runtime.ctx.harnessConversationExecution.info(id)?.state, 'running');
      } finally {
        await reader.cancel();
      }
      release.resolve();
      assert.equal((await finish(id)).body.run.state, 'completed');
    } finally {
      release.resolve();
    }
  },
);
