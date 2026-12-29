import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, setWebRequirements } from '@mini-harness/test-support';

test(
  'unloading conversation routes disconnects replay without cancelling the run',
  { timeout: 15000 },
  async (t) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const { app, request, base, headers } = await fixture(
      t,
      async () => {
        entered.resolve();
        await release.promise;
        return 'Finished';
      },
      (paths) => setWebRequirements(paths, ['harnessWeb', 'harnessConversation']),
    );
    try {
      const { id } = await app.runtime.ctx.harnessSessions.create();
      await request('/sessions/' + id + '/runs', 'POST', { message: 'Wait', target: { leafId: null } });
      await entered.promise;
      const run = app.runtime.ctx.harnessConversation.info(id);
      assert.ok(run);
      const response = await fetch(base + '/api/sessions/' + id + '/events', { headers });
      assert.equal(response.status, 200);
      assert.ok(response.body);
      const reader = response.body.getReader();
      try {
        assert.equal((await reader.read()).done, false);
        await app.runtime.configuration.update([{ id: 'conversation-services', disabled: true }]);
        while (!(await reader.read()).done) {}
        assert.equal(app.runtime.ctx.harnessConversation.info(id)?.state, 'running');
      } finally {
        await reader.cancel();
      }
      release.resolve();
      await app.runtime.ctx.harnessConversation.currentRun(id)?.result;
      assert.equal(app.runtime.ctx.harnessConversation.info(id)?.state, 'completed');
    } finally {
      release.resolve();
    }
  },
);
