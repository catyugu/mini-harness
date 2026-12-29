import { createTestHome, MiniHarnessRuntime, sendRun, sessionTools } from '@mini-harness/test-support';

import { isViewMessage } from '@mini-harness/conversation-stream';
import test from 'node:test';
import assert from 'node:assert/strict';

test('plugin settings update without interrupting a running session', async (t) => {
  const { promise: waiting, resolve: entered } = Promise.withResolvers<void>();
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  const {
    mock,
    paths,
    close: closeHome,
  } = await createTestHome(async () => {
    entered();
    await held;
    return 'Done';
  });
  const runtime = new MiniHarnessRuntime(paths);
  t.after(async () => {
    release();
    await runtime.stop();
    await closeHome();
  });
  await runtime.start();
  const item = await runtime.ctx.harnessSessions.create();
  const pending = sendRun(runtime.ctx, item.id, 'Hold');
  await waiting;
  const original = runtime.ctx.harnessSessions.log(item.id);
  const agent = runtime.ctx.harnessAgent;
  const continuation = runtime.loader.get('auto-continue')!.fiber!.signal;
  await runtime.configuration.update([
    { id: 'theme', config: { appearance: 'dark' } },
    { id: 'agent', config: { maxTurns: 16 } },
    { id: 'auto-continue', config: { graceMs: 1500 } },
    { id: 'subagents', config: { maxParallel: 2 } },
  ]);
  assert.equal(runtime.settings.plugins.find(({ id }) => id === 'theme')?.config?.appearance, 'dark');
  assert.strictEqual(runtime.ctx.harnessAgent, agent);
  assert.equal(continuation.aborted, false);
  assert.strictEqual(runtime.ctx.harnessSessions.log(item.id), original);
  assert.equal(runtime.settings.plugins.find(({ id }) => id === 'subagents')?.config?.maxParallel, 2);
  assert.equal(Boolean(runtime.ctx.harnessConversation.currentRun(item.id)), true);
  await runtime.configuration.editConfig('subagents', (current) => ({
    ...current,
    allowModelSelection: true,
    allowedModels: [{ provider: 'missing', id: 'unavailable' }],
  }));
  const tools = sessionTools(runtime.ctx, item.id);
  for (const name of ['spawn', 'fork']) {
    const tool = tools.find((tool) => tool.name === name);
    assert.ok(tool);
    assert.doesNotMatch(JSON.stringify(tool.parameters), /model/);
  }
  await runtime.configuration.update([{ id: 'files', disabled: true }]);
  assert.equal(runtime.settings.plugins.find(({ id }) => id === 'files')?.disabled, true);
  assert.equal(Boolean(runtime.ctx.harnessConversation.currentRun(item.id)), true);
  release();
  assert.equal(await pending, 'Done');
  const [firstMessage] = runtime.ctx.harnessConversation.history(item.id).timeline.filter(isViewMessage);
  assert.ok(firstMessage);
  await runtime.configuration.update([
    { id: 'files', disabled: true },
    { id: 'session-helper', disabled: true },
  ]);
  await sendRun(runtime.ctx, item.id, 'After the policy changes');
  assert.equal(
    runtime.ctx.harnessConversation.history(item.id).timeline.filter(isViewMessage)[0]?.id,
    firstMessage.id,
  );
  assert.strictEqual(runtime.ctx.harnessSessions.log(item.id), original);
  const advertised = mock.requests.at(-1)?.tools as { function: { name: string } }[];
  assert.equal(
    advertised.some(({ function: tool }) => tool.name === 'read'),
    false,
  );
  assert.ok(
    !sessionTools(runtime.ctx, item.id)
      .map(({ name }) => name)
      .includes('read'),
  );
});
