import { conversationHistory, sendRun, seedInbox } from '../support/runs.ts';
import { expectPresent } from '../support/required.ts';
import test from 'node:test';
import { runTool } from '@mini-harness/tools/execution';
import assert from 'node:assert/strict';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { MiniHarnessRuntime } from '../support/profile.ts';
import { readJson, writeJson } from '@mini-harness/platform/json';
import { createFixturePaths, createMockProvider, recentModelFile } from '../support/mock-provider.ts';

test('recent main model survives child overrides and a restart through the native agent', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const config = readJson<any>(join(paths.home, 'models.json'), {});
  config.providers['local-mock'].models.push({
    ...config.providers['local-mock'].models[0],
    id: 'second-model',
  });
  writeJson(join(paths.home, 'models.json'), config);
  let runtime = new MiniHarnessRuntime(paths);
  t.after(async () => {
    await runtime.stop();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  await runtime.start();
  const old = await runtime.ctx.harnessSessions.create();
  const other = await runtime.ctx.harnessSessions.create();
  await sendRun(runtime.ctx, old.id, 'First');
  const original = conversationHistory(runtime.ctx, old.id);
  await sendRun(runtime.ctx, (await runtime.ctx.harnessSessions.create()).id, 'Choose a model', undefined, {
    model: { provider: 'local-mock', id: 'second-model' },
  });
  assert.equal(runtime.ctx.harnessModelPreference.recent()?.id, 'second-model');
  assert.deepEqual(conversationHistory(runtime.ctx, old.id).timeline, original.timeline);
  assert.deepEqual(conversationHistory(runtime.ctx, old.id).selection, original.selection);
  await sendRun(runtime.ctx, old.id, 'Retain the branch model');
  assert.equal(mock.requests.at(-1)?.model, 'mock-model');
  assert.equal(runtime.ctx.harnessModelPreference.recent()?.id, 'second-model');
  await sendRun(runtime.ctx, (await runtime.ctx.harnessSessions.create()).id, 'Use the application model');
  assert.equal(mock.requests.at(-1)?.model, 'second-model');
  await runtime.configuration.update({
    plugins: [{ id: 'subagents', config: { model: { provider: 'local-mock', id: 'mock-model' } } }],
  });
  const spawn = expectPresent(
    runtime.ctx.harnessTools
      .list({ resourceId: old.id, scope: runtime.ctx.harnessSessions.runScope(old.id) })
      .find(({ name }) => name === 'spawn'),
    'spawn tool',
  );
  for (const [task, model, expected] of [
    ['Use the configured child model', undefined, 'mock-model'],
    ['Override the configured child model', 'second-model', 'second-model'],
  ] as const) {
    const child = await runTool(spawn, task, { task, ...(model && { provider: 'local-mock', model }) });
    const sessionId = String(child.details?.sessionId);
    await runtime.ctx.harnessConversationExecution.currentRun(sessionId)?.result;
    assert.deepEqual(conversationHistory(runtime.ctx, sessionId).selection?.model, {
      provider: 'local-mock',
      id: expected,
    });
    assert.equal(runtime.ctx.harnessModelPreference.recent()?.id, 'second-model');
  }
  seedInbox(runtime.ctx.harnessSessions.log(other.id), {
    id: 'recovered',
    mode: 'queue',
    text: 'Recovered user follow-up',
    origin: { source: 'plugin' },
    images: [],
    model: { provider: 'local-mock', id: 'mock-model' },
  });
  await sendRun(runtime.ctx, other.id, 'Scheduled work', undefined, { source: 'plugin' });
  assert.ok(mock.requests.some(({ model }) => model === 'mock-model'));
  assert.equal(runtime.ctx.harnessModelPreference.recent()?.id, 'second-model');
  await sendRun(runtime.ctx, other.id, 'Other conversation');
  assert.equal(mock.requests.at(-1)?.model, 'mock-model');
  await runtime.stop();
  runtime = new MiniHarnessRuntime(paths);
  await runtime.start();
  assert.equal(runtime.ctx.harnessModelPreference.recent()?.id, 'second-model');
  await sendRun(runtime.ctx, old.id, 'After restart');
  assert.equal(mock.requests.at(-1)?.model, 'mock-model');
  await runtime.configuration.update({ plugins: [{ id: 'pi-adapter', disabled: true }] });
  assert.deepEqual(runtime.ctx.harnessModelPreference.recent(), null);
});

test('a failed recent-model write does not delay accepted input or terminate execution', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const file = join(paths.home, 'models.json');
  const catalog = readJson<{ providers: Record<string, { models: { id: string }[] }> }>(file, {
    providers: {},
  });
  const { models } = expectPresent(catalog.providers['local-mock'], 'local mock provider');
  models.push({ ...expectPresent(models[0], 'original model'), id: 'second-model' });
  writeJson(file, catalog);
  const runtime = new MiniHarnessRuntime(paths);
  t.after(async () => {
    await runtime.stop();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  await runtime.start();
  const context = runtime.ctx;
  const { harnessSessions: registry, harnessConversationExecution: execution } = context;
  const session = await registry.create();
  const config = recentModelFile(paths.home);
  const old = config + '.original';
  renameSync(config, old);
  mkdirSync(config);
  try {
    execution.send(session.id, {
      message: 'Accept this despite the unwritable setting',
      model: { provider: 'local-mock', id: 'second-model' },
      origin: { source: 'user' },
    });
    assert.equal(execution.info(session.id)?.state, 'queued');
    await execution.currentRun(session.id)?.result;
    assert.equal(runtime.ctx.harnessModelPreference.recent()?.id, 'second-model');
    await sendRun(
      context,
      (await registry.create()).id,
      'Use the current preference despite the failed write',
    );
    assert.equal(execution.info(session.id)?.state, 'completed');
    assert.equal(mock.requests.at(-1)?.model, 'second-model');
    await context.harnessModelStore.saveProvider({
      id: 'local-mock',
      name: 'Local mock',
      api: 'openai-completions',
      baseUrl: mock.url,
      models: [models[0]],
    });
    assert.equal(context.harnessModels.resolve({ provider: 'local-mock', id: 'second-model' }), undefined);
    assert.deepEqual(context.harnessModelPreference.recent(), null);
  } finally {
    rmSync(config, { recursive: true, force: true });
    renameSync(old, config);
  }
  await sendRun(context, (await registry.create()).id, 'Select another model', undefined, {
    model: { provider: 'local-mock', id: 'mock-model' },
  });
  assert.equal(context.harnessModelPreference.recent()?.id, 'mock-model');
  await runtime.stop();
  assert.ok(context.logger.buffer.some(({ args }) => args[0] === 'Could not save recent model: %s'));
});

test('explicit and stored models work without the recent-model plugin', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const runtime = new MiniHarnessRuntime(paths);
  t.after(async () => {
    await runtime.stop();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  await runtime.start();
  await runtime.configuration.update({ plugins: [{ id: 'recent-model', disabled: true }] });
  const ctx = runtime.ctx;
  const session = await ctx.harnessSessions.create();
  const model = { provider: 'local-mock', id: 'mock-model' };
  assert.equal(await sendRun(ctx, session.id, 'Explicit', undefined, { model }), 'Mock response');
  assert.equal(await sendRun(ctx, session.id, 'Stored'), 'Mock response');
});
