import { scopeComposition, scopeDeclarations } from '../support/profile.ts';
import { conversationHistory, sendRun } from '../support/runs.ts';
import { isViewMessage } from '@mini-harness/conversation/message';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { storedProfile } from '../support/profile.ts';
import { MiniHarnessRuntime } from '../support/profile.ts';
import { createFixturePaths, createMockProvider } from '../support/mock-provider.ts';

test('plugin settings update without interrupting a running session', async (t) => {
  let entered: () => void;
  let release: () => void = () => {
    throw new Error('Not started');
  };
  const waiting = new Promise<void>((done) => {
    entered = done;
  });
  const held = new Promise<void>((done) => {
    release = done;
  });
  const mock = await createMockProvider(async () => {
    entered();
    await held;
    return 'Done';
  });
  const { root, paths } = createFixturePaths(mock.url);
  const runtime = new MiniHarnessRuntime(paths);
  t.after(async () => {
    release();
    await runtime.stop();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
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
  await assert.rejects(
    runtime.configuration.editConfig('subagents', (current) => ({
      ...current,
      model: { provider: 'missing', id: 'unavailable' },
    })),
    /Unknown child model/,
  );
  await assert.rejects(
    runtime.configuration.editConfig('subagents', (current) => ({
      ...current,
      model: { provider: 'local-mock', id: 'unavailable' },
    })),
    /Unknown child model/,
  );
  assert.equal(runtime.settings.plugins.find(({ id }) => id === 'subagents')?.config?.model, undefined);
  assert.equal(runtime.settings.plugins.find(({ id }) => id === 'subagents')?.config?.maxParallel, 2);
  await runtime.configuration.update([{ id: 'files', disabled: true }]);
  assert.equal(runtime.settings.plugins.find(({ id }) => id === 'files')?.disabled, true);
  assert.equal(Boolean(runtime.ctx.harnessConversation.currentRun(item.id)), true);
  release();
  assert.equal(await pending, 'Done');
  const [firstMessage] = conversationHistory(runtime.ctx, item.id).timeline.filter(isViewMessage);
  assert.ok(firstMessage);
  await runtime.configuration.update([
    { id: 'files', disabled: true },
    { id: 'session-helper', disabled: true },
  ]);
  await sendRun(runtime.ctx, item.id, 'After the policy changes');
  assert.equal(
    conversationHistory(runtime.ctx, item.id).timeline.filter(isViewMessage)[0]?.id,
    firstMessage.id,
  );
  assert.strictEqual(runtime.ctx.harnessSessions.log(item.id), original);
  const advertised = mock.requests.at(-1)?.tools as { function: { name: string } }[];
  assert.equal(
    advertised.some(({ function: tool }) => tool.name === 'read'),
    false,
  );
  assert.ok(
    !runtime.ctx.harnessTools
      .list({ resourceId: item.id, scope: runtime.ctx.harnessSessions.runScope(item.id) })
      .map(({ name }) => name)
      .includes('read'),
  );
});

test(
  'a run waits for scoped composition while another scope can be removed',
  { timeout: 10000 },
  async (t) => {
    let enter = () => {};
    let release = () => {};
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const mock = await createMockProvider();
    const { root, paths } = createFixturePaths(mock.url);
    const runtime = new MiniHarnessRuntime(paths);
    const key = Symbol.for('mini-harness-test-admission');
    const shared = globalThis as typeof globalThis & Record<symbol, (() => Promise<void>) | undefined>;
    shared[key] = () => {
      enter();
      return hold;
    };
    t.after(async () => {
      release();
      delete shared[key];
      await runtime.stop();
      await mock.close();
      rmSync(root, { recursive: true, force: true });
    });
    const folder = join(paths.plugins, 'staged');
    mkdirSync(folder);
    writeFileSync(
      join(folder, 'plugin.js'),
      "export default () => globalThis[Symbol.for('mini-harness-test-admission')]();",
    );
    await runtime.start();
    const target = await runtime.ctx.harnessSessions.create();
    const obsolete = await runtime.ctx.harnessSessions.create();
    const obsoleteScope = `session:${obsolete.id}` as const;
    const obsoleteConfig = { config: [] };
    await runtime.configuration.update([scopeComposition({ [obsoleteScope]: obsoleteConfig })]);
    const otherDirectory = join(root, 'other');
    mkdirSync(otherDirectory);
    const otherWorkspace = runtime.ctx.harnessWorkspaces.register(otherDirectory);
    const other = await runtime.ctx.harnessSessions.create({ workspaceId: otherWorkspace.id });
    const workspace = `workspace:${target.workspaceId}` as const;
    const updating = runtime.configuration.update([
      scopeComposition({
        [workspace]: {
          config: [{ id: 'staged', name: '../../plugins/staged/plugin.js', disabled: false }],
        },
        [obsoleteScope]: obsoleteConfig,
      }),
    ]);
    let targetRun: Promise<string>;
    let sibling: Promise<string>;
    let deletion: Promise<string[]>;
    try {
      await entered;
      targetRun = sendRun(runtime.ctx, target.id, 'Wait for the new composition');
      assert.equal(runtime.ctx.harnessConversation.info(target.id)?.state, 'queued');
      sibling = sendRun(runtime.ctx, other.id, 'Unaffected workspace');
      deletion = runtime.ctx.harnessSessions.delete([obsolete.id]);
    } finally {
      release();
    }
    await updating;
    assert.deepEqual(await deletion, [obsolete.id]);
    assert.equal(
      scopeDeclarations(await storedProfile(paths)).find(({ id }) => id === obsoleteScope),
      undefined,
    );
    assert.equal(
      scopeDeclarations(await storedProfile(paths))
        .find(({ id }) => id === workspace)
        ?.config?.find(({ id }: { id: string }) => id === 'staged')?.disabled,
      false,
    );
    assert.equal(await sibling, 'Mock response');
    assert.equal(await targetRun, 'Mock response');
  },
);
