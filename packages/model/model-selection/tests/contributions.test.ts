import { sendRun, fixture, writePlugin } from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';

test('Web runs with an independent model contribution and no Pi model store', async (t) => {
  const { app, paths, request } = await fixture(t);
  const independentModelEntry = writePlugin(
    paths.plugins,
    'independent-model',
    `
export const inject = ['harnessModels'];
export function apply(ctx) {
  const resolve = (choice) => choice.provider === 'local-fixture'
    ? { provider: 'local-fixture', id: choice.id }
    : undefined;
  ctx.harnessModels.register({
    list: () => [{ provider: 'local-fixture', id: 'one', name: 'One', configured: true, thinkingLevels: [], input: ['text'] }],
    resolve: (choice) => {
      const model = resolve(choice);
      return model && { model, capabilities: { ...model, name: model.id, input: ['text'], contextWindow: 32000, maxTokens: 1024, thinkingLevels: [] } };
    },
  }, {
    async *stream() {
      yield { type: 'done', message: { role: 'assistant', content: [{ type: 'text', text: 'Independent response' }], timestamp: Date.now(), stopReason: 'stop' } };
    },
  });
}
`,
  );
  await request.configure([
    { id: 'pi', disabled: true },
    { id: 'recent-model', disabled: true },
    {
      insert: [{ ...independentModelEntry, id: 'core:fixture-model', disabled: false }],
    },
  ]);
  assert.equal(app.runtime.ctx.get('harnessProviderAdministration'), undefined);
  const models = await request.expect(200, '/models');
  assert.equal(Object.hasOwn(models.body, 'providers'), false);
  assert.equal(Object.hasOwn(models.body, 'protocols'), false);
  await request.expect(404, '/providers');
  await request.expect(404, '/providers', 'PUT', { id: 'missing' });
  assert.ok(models.body.models.some((model: { provider: string }) => model.provider === 'local-fixture'));
  const session = await app.runtime.ctx.harnessSessions.create({ workspaceId: null });
  assert.equal(
    await sendRun(app.runtime.ctx, session.id, 'Use a dynamic model', undefined, {
      model: { provider: 'local-fixture', id: 'dynamic' },
    }),
    'Independent response',
  );
});

test('model contributions select matching capabilities and transport, and reject equal-ranked conflicts', async (t) => {
  const { app, paths, request } = await fixture(t);
  const model = app.runtime.ctx.harnessModelPreference.recent();
  assert.ok(model);
  const ctx = app.runtime.ctx;
  let catalogChanges = 0;
  t.after(
    ctx.on('models/catalog-changed', () => {
      catalogChanges++;
    }),
  );
  const plugin = (name: string, priority: number, input: string[]) =>
    writePlugin(
      paths.plugins,
      name,
      `
export const inject = ['harnessModels'];
export function apply(ctx) {
  const model = ${JSON.stringify(model)};
  const input = ${JSON.stringify(input)};
  const resolve = (choice) => choice.provider === model.provider && choice.id === model.id ? model : undefined;
  ctx.harnessModels.register({
    list: () => [{ ...model, name: ${JSON.stringify(name)}, configured: true, input, thinkingLevels: [] }],
    resolve: (choice) => resolve(choice) && { model, capabilities: { id: model.id, name: ${JSON.stringify(name)}, input, contextWindow: 64000, maxTokens: 4096, thinkingLevels: [] } },
  }, {
    async *stream() {
      yield { type: 'done', message: { role: 'assistant', content: [{ type: 'text', text: ${JSON.stringify(name)} }], timestamp: Date.now(), stopReason: 'stop' } };
    },
  }, ${priority});
}
`,
    );
  plugin('model-low', 0, ['text']);
  plugin('model-high', 1, ['text', 'image']);
  plugin('model-tie', 1, ['text']);
  const toggle = async (name: string, disabled: boolean) => {
    await request.configure([
      disabled
        ? { id: name, disabled }
        : { insert: [{ id: name, name: '../../plugins/' + name + '/plugin.js' }] },
    ]);
  };
  const list = () =>
    ctx.harnessModels.list().filter(({ provider, id }) => provider === model.provider && id === model.id);
  const session = await ctx.harnessSessions.create();
  await toggle('model-low', false);
  assert.equal(catalogChanges, 1);
  assert.equal(list()[0]?.name, 'model-low');
  const binding = ctx.harnessModels.resolve(model);
  assert.ok(binding);
  assert.deepEqual(binding.capabilities.input, ['text']);
  const invalid = {
    model,
    messages: [],
    systemPrompt: '',
    signal: new AbortController().signal,
    thinkingLevel: 'off' as const,
  };
  await assert.rejects(binding.countInputTokens(invalid), /does not support/);
  await assert.rejects(
    binding.stream(invalid, () => assert.fail()),
    /does not support/,
  );
  assert.equal(await sendRun(ctx, session.id, 'Low priority', undefined, { model }), 'model-low');
  await toggle('model-high', false);
  assert.equal(list()[0]?.name, 'model-high');
  assert.deepEqual(ctx.harnessModels.resolve(model)?.capabilities.input, ['text', 'image']);
  assert.equal(await sendRun(ctx, session.id, 'High priority', undefined, { model }), 'model-high');
  await toggle('model-tie', false);
  assert.deepEqual(list(), []);
  assert.equal(ctx.harnessModels.resolve(model), undefined);
  await assert.rejects(
    sendRun(ctx, session.id, 'Ambiguous model', undefined, { model }),
    /Unknown model|Configure a model/,
  );
  await toggle('model-tie', true);
  assert.equal(list()[0]?.name, 'model-high');
  await toggle('model-high', true);
  assert.equal(list()[0]?.name, 'model-low');
  await toggle('model-low', true);
  assert.equal(await sendRun(ctx, session.id, 'Restore Pi', undefined, { model }), 'Mock response');
  const adapter = {
    accepts: (choice: typeof model) => choice.provider === model.provider,
    async *stream() {
      assert.fail('Ambiguous adapter must not stream');
    },
  };
  const first = ctx.harnessModels.registerOverride(adapter);
  const second = ctx.harnessModels.registerOverride(adapter);
  try {
    assert.equal(ctx.harnessModels.resolve(model), undefined);
    assert.deepEqual(ctx.harnessModelPreference.recent(), model);
    assert.equal((await request('/models')).body.recent, null);
  } finally {
    second();
    first();
  }
  assert.deepEqual(ctx.harnessModels.resolve(model)?.model, model);
  const before = catalogChanges;
  await ctx.parallel('models/source-changed', 'auth');
  assert.equal(catalogChanges, before);

  const metadata = ctx.harnessModels.resolve(model)!.capabilities;
  const entries = list();
  const dispose = ctx.harnessModels.register(
    {
      list: () => entries,
      resolve: (choice) =>
        choice.provider === model.provider ? { model, capabilities: metadata } : undefined,
    },
    adapter,
    10,
  );
  // Direct paired registration and release each publish once.
  assert.equal(catalogChanges, before + 1);
  dispose();
  assert.equal(catalogChanges, before + 2);

  // A plugin cannot edit its owning Profile during candidate activation.
  const rejectModelUpdateEntry = writePlugin(
    paths.plugins,
    'reject-model-update',
    `
export const inject = ['harnessProviderAdministration'];
export async function apply(ctx) {
  const provider = ctx.harnessProviderAdministration.providers().find(({ id }) => id === 'local-mock');
  await ctx.harnessProviderAdministration.removeProvider(provider);
  throw new Error('Rejected graph');
}
`,
  );
  const rejected = await request.configure(
    [
      {
        insert: [{ ...rejectModelUpdateEntry, disabled: false }],
      },
    ],
    409,
  );
  assert.match(
    JSON.stringify(rejected.body),
    /cannot (?:wait for its own Profile update|change the Profile during setup or cleanup)/,
  );
  assert.deepEqual(ctx.harnessModels.resolve(model)?.model, model);
});
