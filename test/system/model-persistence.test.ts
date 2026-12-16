import { conversationHistory, sendRun, seedInbox } from '../support/runs.ts';
import { expectPresent } from '../support/required.ts';
import test from 'node:test';
import { runTool } from '@mini-harness/tools/execution';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { writeAtomic } from '@mini-harness/platform/json';
import { MiniHarnessRuntime } from '../support/profile.ts';
import {
  createFixturePaths,
  createMockProvider,
  fixtureProfileFile,
  readProviderConfiguration,
  writeProviderConfiguration,
} from '../support/mock-provider.ts';

test('recent main model survives child overrides and a restart through the native agent', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const config = readProviderConfiguration(paths.home);
  config.models.push({
    ...config.models[0]!,
    id: 'second-model',
  });
  writeProviderConfiguration(paths.home, config);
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
  await runtime.configuration.update([
    {
      id: 'subagents',
      config: { allowModelSelection: true, allowedModels: [{ provider: 'local-mock', id: 'second-model' }] },
    },
  ]);
  const spawn = expectPresent(
    runtime.ctx.harnessTools
      .list({ resourceId: old.id, scope: runtime.ctx.harnessSessions.runScope(old.id) })
      .find(({ name }) => name === 'spawn'),
    'spawn tool',
  );
  for (const [task, model, expected] of [
    ['Inherit the parent model', undefined, 'mock-model'],
    ['Choose an authorized model', 'second-model', 'second-model'],
  ] as const) {
    const child = await runTool(spawn, task, {
      task,
      ...(model && { model: { provider: 'local-mock', id: model } }),
    });
    const sessionId = child.details?.sessionId;
    assert.ok(typeof sessionId === 'string');
    await runtime.ctx.harnessConversation.currentRun(sessionId)?.result;
    assert.deepEqual(conversationHistory(runtime.ctx, sessionId).selection?.model, {
      provider: 'local-mock',
      id: expected,
    });
    assert.equal(runtime.ctx.harnessModelPreference.recent()?.id, 'second-model');
  }
  const task = 'Unauthorized override';
  await assert.rejects(
    runTool(spawn, task, { task, model: { provider: 'local-mock', id: 'mock-model' } }),
    /Invalid arguments/,
  );
  await runtime.configuration.update([{ id: 'subagents', config: { allowModelSelection: false } }]);
  await assert.rejects(
    runTool(spawn, task, { task, model: { provider: 'local-mock', id: 'second-model' } }),
    /authorized child model/,
  );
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
  await runtime.configuration.update([{ id: 'recent-model', disabled: true }]);
  const independent = await runtime.ctx.harnessSessions.create();
  const model = { provider: 'local-mock', id: 'second-model' };
  assert.equal(await sendRun(runtime.ctx, independent.id, 'Explicit', undefined, { model }), 'Mock response');
  assert.equal(await sendRun(runtime.ctx, independent.id, 'Stored'), 'Mock response');
  assert.equal(mock.requests.at(-1)?.model, 'second-model');
  await runtime.configuration.update([{ id: 'recent-model', disabled: false }]);
  await runtime.configuration.update([{ id: 'pi', disabled: true }]);
  assert.equal(runtime.ctx.harnessModelPreference.recent()?.id, 'second-model');
  assert.equal(runtime.ctx.harnessModels.resolve({ provider: 'local-mock', id: 'second-model' }), undefined);
});

test('a failed recent-model write does not delay accepted input or terminate execution', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const catalog = readProviderConfiguration(paths.home);
  const models = catalog.models;
  models.push({ ...models[0]!, id: 'second-model' });
  writeProviderConfiguration(paths.home, catalog);
  const runtime = new MiniHarnessRuntime(paths);
  t.after(async () => {
    await runtime.stop();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  await runtime.start();
  const context = runtime.ctx;
  const { harnessSessions: registry, harnessConversation: execution } = context;
  const session = await registry.create();
  const providerBeforeFailure = (await context.harnessProviderAdministration.directory()).providers.find(
    ({ id }) => id === 'local-mock',
  )!;
  const config = fixtureProfileFile(paths.home);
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
    await runtime.loader.idle();
    assert.equal(runtime.ctx.harnessModelPreference.recent()?.id, 'mock-model');
    await sendRun(
      context,
      (await registry.create()).id,
      'Use the accepted preference after the failed write',
    );
    assert.equal(execution.info(session.id)?.state, 'completed');
    assert.equal(mock.requests.at(-1)?.model, 'mock-model');
    await assert.rejects(
      context.harnessProviderAdministration.saveProvider({
        id: 'local-mock',
        version: providerBeforeFailure.version,
        name: 'Local mock',
        api: 'openai-completions',
        baseUrl: mock.url,
        models: [models[0]!],
      }),
    );
    assert.ok(context.harnessModels.resolve({ provider: 'local-mock', id: 'second-model' }));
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

test('Pi provider edits retain private source expressions and persist the ordered catalog through restart', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const config = readProviderConfiguration(paths.home);
  const models = config.models;
  models.push({ ...models[0]!, id: 'second-model', name: 'Second Model', thinkingLevels: { off: null } });
  models[0]!.thinkingLevels = {};
  writeProviderConfiguration(paths.home, config);
  const file = fixtureProfileFile(paths.home);
  const source = readFileSync(file, 'utf8')
    .replace(
      'baseUrl: ' + mock.url,
      'baseUrl: !!js ' + JSON.stringify(JSON.stringify(mock.url)) + ' # Keep endpoint',
    )
    .replace('name: Mock Model', 'name: !!js ' + JSON.stringify(JSON.stringify('Mock Model')))
    .replace(
      /^( +)apiKeyEnv: LOCAL_MOCK_API_KEY$/m,
      (_, indent: string) =>
        indent +
        'apiKeyEnv: !!js ' +
        JSON.stringify(JSON.stringify('LOCAL_MOCK_API_KEY')) +
        '\n' +
        indent +
        'headers: !!js \'({ "X-Test": harnessCredentials.resolve("LOCAL_MOCK_API_KEY") })\'',
    );
  assert.equal((source.match(/!!js/g) ?? []).length, 4);
  writeAtomic(file, source);
  let runtime = new MiniHarnessRuntime(paths);
  t.after(async () => {
    await runtime.stop();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  await runtime.start();
  const store = runtime.ctx.harnessProviderAdministration;
  const { providers } = await store.directory();
  const provider = expectPresent(
    providers.find(({ id }) => id === 'local-mock'),
    'local mock',
  );
  const openai = expectPresent(
    providers.find(({ id }) => id === 'openai'),
    'OpenAI',
  );
  await Promise.all([
    store.saveProvider({
      id: provider.id,
      version: provider.version,
      name: 'Renamed provider',
      api: provider.api,
      baseUrl: provider.baseUrl,
      models: [...provider.models].reverse(),
    }),
    store.saveProvider({
      id: 'openai',
      version: openai.version,
      key: 'test-credential',
    }),
  ]);
  const saved = readFileSync(file, 'utf8');
  assert.equal((saved.match(/!!js/g) ?? []).length, 2);
  assert.match(saved, /# Keep endpoint/);
  assert.doesNotMatch(saved, /local-test-only|test-credential/);
  await runtime.stop();
  runtime = new MiniHarnessRuntime(paths);
  await runtime.start();
  const reopened = expectPresent(
    (await runtime.ctx.harnessProviderAdministration.directory()).providers.find(
      ({ id }) => id === provider.id,
    ),
    'reopened local mock',
  );
  assert.equal(reopened.name, 'Renamed provider');
  assert.deepEqual(
    reopened.models.map(({ id, name, thinkingLevels }) => [id, name, thinkingLevels]),
    [
      ['second-model', 'Second Model', { off: null }],
      ['mock-model', 'Mock Model', {}],
    ],
  );
  assert.equal(
    await sendRun(runtime.ctx, (await runtime.ctx.harnessSessions.create()).id, 'After provider edit'),
    'Mock response',
  );
});
