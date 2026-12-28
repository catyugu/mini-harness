import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { resolveConfig } from '@mini-harness/cordis';
import pi from '../src/index.ts';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import { PiModels } from '../src/server/pi-adapter.ts';
import { PiCredentials } from '../src/server/credentials.ts';
import { Provider } from '../src/server/provider.ts';
import type { Paths } from '@mini-harness/environment';
import { MiniHarnessRuntime } from '../../../../test/support/profile.ts';
import type { ModelChoice, LlmEvent, LlmRequest, NativeMessage } from '@mini-harness/llm';
import {
  createFixturePaths,
  createMockProvider,
  fixtureProfileFile,
  readProviderConfiguration,
  writeProviderConfiguration,
} from '../../../../test/support/mock-provider.ts';
import { parseProvider, type PiConfig } from '../src/server/provider-settings.ts';

async function fixtureModels(paths: Paths) {
  const runtime = new MiniHarnessRuntime(paths);
  await runtime.start();
  const ctx = runtime.ctx;
  const administration = ctx.harnessProviderAdministration;
  return {
    close: () => runtime.stop(),
    togglePi: (disabled: boolean) => runtime.configuration.update([{ id: 'pi', disabled }]),
    list: () => ctx.harnessModels.list(),
    resolve: (choice: ModelChoice) => ctx.harnessModels.resolve(choice),
    available: () => ctx.harnessModels.available(),
    providers: async () => (await administration.directory()).providers,
    defaultModels: (id: string) => administration.defaultModels(id),
    definition(choice: ModelChoice) {
      const config = ctx.harnessLoader.get('pi')?.fiber?.effectiveConfig as PiConfig;
      const pi = new PiModels(new PiCredentials(ctx.harnessCredentials));
      return pi
        .create(config.providers[choice.provider] ?? { id: choice.provider })
        .models.find(({ id }) => id === choice.id);
    },
    async saveProvider(input: Record<string, unknown>) {
      const info = (await administration.directory()).providers.find(({ id }) => id === input.id);
      return administration.saveProvider({ version: info?.version, ...input });
    },
    async removeProvider(input: { id: string }) {
      const info = (await administration.directory()).providers.find(({ id }) => id === input.id);
      return administration.removeProvider({ version: info?.version, ...input });
    },
    discoverModels(input: Record<string, unknown>, signal: AbortSignal) {
      return administration.discoverModels(input, signal);
    },
    async *stream(request: LlmRequest) {
      const binding = ctx.harnessModels.resolve(request.model);
      if (!binding) throw new Error('Model is unavailable');
      const events: LlmEvent[] = [];
      await binding.stream(request, (event) => {
        events.push(event);
      });
      yield* events;
    },
  };
}

test('model adapter streams native messages, tool calls and metadata through the HTTP provider', async (t) => {
  const mock = await createMockProvider(({ messages }) =>
    messages.at(-1)?.role === 'tool' ? 'Tool complete' : { tool: 'inspect', args: { path: 'note.txt' } },
  );
  const { root, paths } = createFixturePaths(mock.url);
  const adapter = await fixtureModels(paths);
  t.after(async () => {
    await adapter.close();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });

  const choice = { provider: 'local-mock', id: 'mock-model' };
  const connection = { api: 'openai-completions', baseUrl: mock.url, key: 'test-only-key' };
  const discovered = await adapter.discoverModels(connection, t.signal);
  assert.deepEqual(
    discovered.map(({ id }) => id),
    ['mock-model', 'discovered-model'],
  );
  assert.equal(discovered[1]?.contextWindow, 65536);
  await assert.rejects(
    adapter.discoverModels({ ...connection, baseUrl: mock.url + '/missing' }, t.signal),
    /HTTP 404/,
  );
  const input: NativeMessage = {
    role: 'user',
    content: [{ type: 'text', text: 'Inspect the note' }],
    timestamp: Date.now(),
  };
  const request = {
    model: choice,
    systemPrompt: 'You inspect files.',
    messages: [input],
    tools: [
      {
        name: 'inspect',
        description: 'Inspect a file',
        parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      },
    ],
    signal: new AbortController().signal,
  };
  const first: LlmEvent[] = [];
  for await (const event of adapter.stream(request)) first.push(event);
  const final = first.find((event) => event.type === 'done');
  assert.ok(final && final.type === 'done', 'Model must produce a terminal event');
  assert.equal(final.message.stopReason, 'toolUse');
  assert.ok(final.message.providerData);
  assert.equal(final.message.providerData.api, 'openai-completions');
  const call = final.message.content.find((part) => part.type === 'toolCall');
  assert.ok(call && call.type === 'toolCall');
  assert.deepEqual(call.arguments, { path: 'note.txt' });
  assert.ok(first.some((event) => event.type === 'tool-call' && event.call.id === call.id));
  const messages: NativeMessage[] = [
    input,
    final.message,
    {
      role: 'toolResult',
      content: [{ type: 'text', text: 'Contents' }],
      toolCallId: call.id,
      toolName: call.name,
      state: 'finished',
      timestamp: Date.now(),
    },
  ];
  let answer = '';
  for await (const event of adapter.stream({ ...request, messages }))
    if (event.type === 'text-delta') answer += event.text;
  assert.equal(answer, 'Tool complete');
  const latest = mock.requests.at(-1);
  assert.ok(latest);
  const lastMessage = latest.messages as { role?: string }[];
  assert.equal(lastMessage.at(-1)?.role, 'tool');
  const capabilities = adapter.resolve(choice)?.capabilities;
  assert.ok(capabilities);
  assert.equal(capabilities.contextWindow, 32768);
  const builtin = builtinModels();
  assert.deepEqual(
    new Set((await adapter.providers()).filter(({ custom }) => !custom).map(({ id }) => id)),
    new Set(builtin.getProviders().map(({ id }) => id)),
  );
  const expected = builtin.getModels();
  assert.equal(adapter.list().filter(({ provider }) => provider !== 'local-mock').length, expected.length);
  const requiredThinking = expected.find((model) => !getSupportedThinkingLevels(model).includes('off'));
  assert.ok(requiredThinking, 'Pi has a chat model that cannot disable reasoning');
  assert.deepEqual(
    adapter.resolve({ provider: requiredThinking.provider, id: requiredThinking.id })?.capabilities
      .thinkingLevels,
    getSupportedThinkingLevels(requiredThinking),
  );
  const configured = adapter.list().find(({ provider }) => provider === 'local-mock');
  assert.ok(configured);
  assert.equal(configured.configured, true);

  const models = (await adapter.providers()).find(({ id }) => id === choice.provider)!.models;
  const edit = {
    id: choice.provider,
    name: 'Updated provider',
    api: 'openai-responses',
    baseUrl: mock.url + '/new',
    models,
  };
  await assert.rejects(
    adapter.saveProvider({ ...edit, api: 'unsupported-protocol' }),
    /Unsupported API protocol/,
  );
  const advanced = {
    ...models[0],
    thinkingLevels: { off: null, max: 'ultra' },
    cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
  };
  for (const thinkingLevels of [{ high: 5 }, { high: null }, { bad: 'bad' }, { off: '' }, null, [], false]) {
    await assert.rejects(
      adapter.saveProvider({ ...edit, models: [{ ...advanced, thinkingLevels }] }),
      /providers\.local-mock\.models\[0\]\.thinkingLevels/,
    );
  }
  assert.deepEqual(
    adapter.list().find((m) => m.provider === choice.provider),
    configured,
  );
  await adapter.saveProvider({
    ...connection,
    id: choice.provider,
    name: edit.name,
    models: [{ ...advanced, thinkingLevels: { max: 'ultra', off: 'none' } }],
  });
  for (const thinkingLevel of ['max', 'off'] as const) {
    for await (const event of adapter.stream({ ...request, thinkingLevel })) if (event.type === 'done') break;
    assert.equal(mock.requests.at(-1)?.reasoning_effort, thinkingLevel === 'max' ? 'ultra' : 'none');
  }
  await assert.rejects(
    adapter.saveProvider({
      ...edit,
      api: 'google-generative-ai',
      models: [{ ...advanced, compat: { supportsDeveloperRole: false } }],
    }),
    /providers\.local-mock\.models\[0\]\.compat/,
  );
  await adapter.saveProvider({
    ...edit,
    models: [{ ...advanced, compat: { supportsDeveloperRole: false } }],
  });

  const restored = (await adapter.providers()).find(({ id }) => id === choice.provider)?.models[0];
  assert.ok(restored);
  assert.deepEqual(restored.thinkingLevels, advanced.thinkingLevels);
  assert.deepEqual(restored.cost, advanced.cost);
  assert.deepEqual(restored.compat, { supportsDeveloperRole: false });
  assert.deepEqual(adapter.resolve(choice)?.capabilities?.thinkingLevels, ['off', 'max']);
  const selected = adapter.definition(choice);
  assert.equal(selected?.thinkingLevelMap?.off, undefined);
  assert.equal(selected?.api, 'openai-responses');
  assert.equal(selected?.baseUrl, mock.url + '/new');
  const failed: LlmEvent[] = [];
  for await (const event of adapter.stream({ ...request, thinkingLevel: 'max' })) failed.push(event);
  const terminal = failed.find((event) => event.type === 'done');
  assert.equal(terminal?.message.stopReason, 'error');
  assert.match(terminal?.message.errorMessage ?? '', /404/);
});

test('model discovery and validation preserve credentials and working model bindings', async (t) => {
  const mock = await createMockProvider();
  const draft = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const store = await fixtureModels(paths);
  t.after(async () => {
    await store.close();
    await mock.close();
    await draft.close();
    rmSync(root, { recursive: true, force: true });
  });

  const provider = (await store.providers()).find(({ id }) => id === 'local-mock');
  assert.ok(provider);
  const connection = { id: provider.id, api: provider.api, baseUrl: provider.baseUrl, key: '' };
  const changed = { ...connection, api: 'openai-responses', baseUrl: draft.url };
  await store.discoverModels(connection, t.signal);
  await store.discoverModels(changed, t.signal);

  const settings = { name: provider.name, models: provider.models };
  await store.saveProvider({ ...connection, ...settings, key: 'saved-key' });
  const configFile = fixtureProfileFile(paths.home);
  const authFile = join(paths.home, '.credentials.yaml');
  const config = readFileSync(configFile, 'utf8');
  const auth = readFileSync(authFile, 'utf8');
  await store.discoverModels(connection, t.signal);
  await store.discoverModels(changed, t.signal);
  await store.discoverModels({ ...changed, key: 'draft-key' }, t.signal);
  assert.deepEqual(mock.discoveryAuthorizations, ['Bearer local-test-only', 'Bearer saved-key']);
  assert.deepEqual(draft.discoveryAuthorizations, [undefined, 'Bearer saved-key', 'Bearer draft-key']);
  assert.equal(readFileSync(configFile, 'utf8'), config);
  assert.equal(readFileSync(authFile, 'utf8'), auth);

  await store.saveProvider({ ...changed, ...settings });
  assert.equal(readFileSync(authFile, 'utf8'), auth);
  await store.saveProvider({ id: 'openai', key: 'native-saved-key' });
  await store.discoverModels({ id: 'openai', api: 'openai-completions', baseUrl: draft.url }, t.signal);
  assert.equal(draft.discoveryAuthorizations.at(-1), undefined);
  const validate = (models: unknown) => resolveConfig(pi.Config, { providers: { demo: { models } } });
  assert.throws(() => resolveConfig(pi.Config, []), /configuration: expected an object/);
  assert.throws(
    () => resolveConfig(pi.Config, { 'secret/value': 1 }),
    (error) => /configuration: only providers/.test(String(error)) && !String(error).includes('secret/value'),
  );
  assert.throws(
    () => resolveConfig(pi.Config, { providers: { demo: { 'secret/header': 1 } } }),
    (error) => /providers\.demo: only/.test(String(error)) && !String(error).includes('secret/header'),
  );
  assert.throws(() => validate({}), /providers\.demo\.models:.*array/i);
  assert.throws(() => validate([null]), /providers\.demo\.models\[0\]:.*object/i);
  assert.throws(() => validate([provider.models[0], provider.models[0]]), /models\[1\]\.id: duplicate/);
  const model = { provider: 'local-mock', id: 'mock-model' };
  const invalidProvider = readProviderConfiguration(paths.home);
  invalidProvider.apiKeyEnv = '!run-a-command';
  assert.throws(() => parseProvider(invalidProvider), /credential reference/);
  assert.deepEqual(store.resolve(model)?.model, model);
  await assert.rejects(async () => {
    for await (const _ of store.stream({
      model,
      systemPrompt: '',
      signal: new AbortController().signal,
      messages: [
        {
          role: 'user',
          timestamp: Date.now(),
          content: [{ type: 'image', mimeType: 'image/png', data: 'AA==' }],
        },
      ],
    })) {
      /* drain */
    }
  }, /does not support image/);
  assert.equal(mock.requests.length + draft.requests.length, 0);
});

test('credential updates serialize across providers and survive adapter replacement without leaking keys', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const adapter = await fixtureModels(paths);
  t.after(async () => {
    await adapter.close();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });

  await Promise.all([
    adapter.saveProvider({ id: 'openai', key: 'first-secret', baseUrl: mock.url }),
    adapter.saveProvider({ id: 'anthropic', key: 'second-secret', baseUrl: mock.url }),
  ]);
  const saved = parse(readFileSync(join(paths.home, '.credentials.yaml'), 'utf8'));
  assert.equal(saved.records['llm-pi-ai/openai'].key, 'first-secret');
  assert.equal(saved.records['llm-pi-ai/anthropic'].key, 'second-secret');
  if (process.platform !== 'win32')
    assert.equal(statSync(join(paths.home, '.credentials.yaml')).mode & 0o777, 0o600);
  assert.doesNotMatch(JSON.stringify(await adapter.providers()), /first-secret|second-secret/);
  for (const id of ['openai', 'anthropic'])
    assert.equal((await adapter.providers()).find((provider) => provider.id === id)?.baseUrl, mock.url);
  const replacement = await fixtureModels(paths);

  await replacement.available();
  const openai = (await replacement.providers()).find(({ id }) => id === 'openai');
  assert.ok(openai?.configured && openai.storedCredential);
  await replacement.removeProvider({ id: 'openai' });
  assert.deepEqual(
    parse(readFileSync(join(paths.home, '.credentials.yaml'), 'utf8')).records['llm-pi-ai/openai'],
    { kind: 'api-key', key: 'first-secret' },
  );
  assert.equal(
    parse(readFileSync(join(paths.home, '.credentials.yaml'), 'utf8')).records['llm-pi-ai/anthropic'].key,
    'second-secret',
  );
  const removed = (await replacement.providers()).find(({ id }) => id === 'openai');
  assert.ok(removed && !removed.enabled && removed.storedCredential);
  assert.equal(
    replacement.list().some(({ provider }) => provider === 'openai'),
    false,
  );
  await replacement.saveProvider({ id: 'openai', version: removed.version });
  await replacement.available();
  const restored = (await replacement.providers()).find(({ id }) => id === 'openai');
  assert.ok(restored?.enabled && restored.configured && restored.storedCredential);
  assert.equal((await replacement.providers()).filter(({ id }) => id === 'openai').length, 1);
  await assert.rejects(
    replacement.saveProvider({ id: 'openai', version: removed.version, key: 'stale-secret' }),
    /Configuration changed/,
  );
  assert.equal(
    parse(readFileSync(join(paths.home, '.credentials.yaml'), 'utf8')).records['llm-pi-ai/openai'].key,
    'first-secret',
  );
  await replacement.close();
});

test('built-in edits retain native routing and credentials, including after restoring the catalog', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const store = await fixtureModels(paths);
  t.after(async () => {
    await store.close();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });

  const id = 'groq';
  const defaults = store.defaultModels(id);
  const [first, second] = defaults;
  assert.ok(first && second);
  assert.equal(first.thinkingLevels, undefined);
  const inherited = store.resolve({ provider: id, id: first.id })?.capabilities.thinkingLevels;

  await store.saveProvider({ id, baseUrl: mock.url, key: 'groq-local-key', models: [] });
  assert.deepEqual((await store.providers()).find((provider) => provider.id === id)?.models, []);
  assert.equal(store.resolve({ provider: id, id: first.id }), undefined);
  const model = { provider: id, id: 'registered-model' };
  await store.saveProvider({
    id,
    baseUrl: mock.url,
    models: [
      { ...first, id: model.id, contextWindow: 32768, maxTokens: 1024 },
      { ...first, id: 'disabled', thinkingLevels: {} },
      { ...first, id: 'off-only', thinkingLevels: { off: null } },
      { ...first, id: 'required', thinkingLevels: { max: 'custom' } },
    ],
  });

  assert.deepEqual(store.resolve(model)?.capabilities.thinkingLevels, inherited);
  for (const [name, expected] of [
    ['disabled', []],
    ['off-only', ['off']],
    ['required', ['max']],
  ] as const) {
    assert.deepEqual(store.resolve({ provider: id, id: name })?.capabilities.thinkingLevels, expected);
    assert.deepEqual(store.list().find((m) => m.provider === id && m.id === name)?.thinkingLevels, expected);
  }
  assert.deepEqual(store.resolve(model)?.model, model);
  assert.equal(store.resolve(model)?.capabilities.name, first.name);
  assert.equal(store.resolve({ ...model, id: 'unregistered-model' }), undefined);
  const events: LlmEvent[] = [];
  for await (const event of store.stream({
    model,
    systemPrompt: '',
    messages: [
      {
        role: 'user',
        content: [{ type: 'text', text: 'Use the saved built-in configuration' }],
        timestamp: Date.now(),
      },
    ],
    signal: t.signal,
  }))
    events.push(event);
  assert.ok(events.some((event) => event.type === 'done' && event.message.stopReason === 'stop'));
  assert.equal(mock.requests.at(-1)?.model, model.id);
  // A native template remains explicit even if an older override used the same model ID.
  await store.saveProvider({
    id,
    baseUrl: mock.url,
    models: [{ ...first, id: second.id }],
  });
  const original = store.defaultModels(id).find((model) => model.id === second.id)!;
  await store.saveProvider({
    id,
    baseUrl: mock.url,
    models: [{ ...original, name: 'Restored then edited' }],
  });
  assert.equal(
    (await store.providers()).find((provider) => provider.id === id)?.models[0]?.templateId,
    original.id,
  );
  const restoredChoice = { provider: id, id: original.id };
  const expected = store.definition(restoredChoice);
  assert.ok(expected);
  assert.equal(expected.provider, id);
  assert.equal('models' in expected || 'authStatus' in expected || 'key' in expected, false);

  assert.deepEqual(store.definition(restoredChoice), expected);
  assert.equal(expected?.contextWindow, original.contextWindow);

  const partial = { id: original.id, templateId: original.id };
  await assert.rejects(store.saveProvider({ id, models: [partial] }), /models\[0\]\.name: required/);
  assert.throws(() => parseProvider({ id, models: [partial] }), /models\[0\]\.name: required/);
  assert.deepEqual(store.definition(restoredChoice), expected);
  await store.saveProvider({ id, baseUrl: '' });
  const restored = (await store.providers()).find((provider) => provider.id === id);
  assert.ok(restored && restored.storedCredential && !restored.custom);
  assert.equal(restored.baseUrl, restored.defaultBaseUrl);
  assert.deepEqual(restored.models, defaults);
  assert.equal(store.resolve(model), undefined);
});

test('updating one Pi connection withdraws only its selected generation', { timeout: 20000 }, async (t) => {
  const aStarted = Promise.withResolvers<void>();
  const aRelease = Promise.withResolvers<void>();
  const bStarted = Promise.withResolvers<void>();
  const bRelease = Promise.withResolvers<void>();
  const aRestarted = Promise.withResolvers<void>();
  const bRestarted = Promise.withResolvers<void>();
  const bLastRelease = Promise.withResolvers<void>();
  let aCalls = 0;
  let bCalls = 0;
  const a = await createMockProvider(async () => {
    if (++aCalls === 1) aStarted.resolve();
    else aRestarted.resolve();
    await aRelease.promise;
    return 'A';
  });
  const b = await createMockProvider(async () => {
    if (++bCalls === 1) {
      bStarted.resolve();
      await bRelease.promise;
    } else {
      bRestarted.resolve();
      await bLastRelease.promise;
    }
    return 'B';
  });
  const { root, paths } = createFixturePaths(a.url);
  const config = readProviderConfiguration(paths.home);
  writeProviderConfiguration(paths.home, { ...config, id: 'other', baseUrl: b.url });
  const store = await fixtureModels(paths);
  t.after(async () => {
    aRelease.resolve();
    bRelease.resolve();
    bLastRelease.resolve();
    await store.close();
    await a.close();
    await b.close();
    rmSync(root, { recursive: true, force: true });
  });

  const modelA = { provider: 'local-mock', id: 'mock-model' };
  const modelB = { provider: 'other', id: 'mock-model' };
  const bindingA = store.resolve(modelA)!;
  const bindingB = store.resolve(modelB)!;
  const request = {
    systemPrompt: '',
    messages: [
      { role: 'user' as const, content: [{ type: 'text' as const, text: 'Wait' }], timestamp: Date.now() },
    ],
    signal: t.signal,
  };
  const cancelled = assert.rejects(bindingA.stream({ ...request, model: modelA }, () => {}));
  const events: LlmEvent[] = [];
  const unaffected = bindingB.stream({ ...request, model: modelB }, (event) => events.push(event));
  await Promise.all([aStarted.promise, bStarted.promise]);

  await assert.rejects(store.saveProvider({ ...config, api: 'unsupported-protocol' }));
  assert.equal(store.resolve(modelA)?.capabilities.name, config.models[0]!.name);
  await store.saveProvider({ ...config, models: [{ ...config.models[0]!, name: 'Updated A' }] });
  await cancelled;
  assert.equal(store.resolve(modelA)?.capabilities.name, 'Updated A');
  await assert.rejects(bindingA.stream({ ...request, model: modelA }, () => {}));
  const updated = store.resolve(modelA)!;
  const removed = assert.rejects(updated.stream({ ...request, model: modelA }, () => {}));
  await aRestarted.promise;
  await store.removeProvider({ id: modelA.provider });
  await removed;
  assert.equal(store.resolve(modelA), undefined);
  aRelease.resolve();
  bRelease.resolve();
  await unaffected;
  assert.ok(events.some((event) => event.type === 'done' && event.message.stopReason === 'stop'));
  const stopped = assert.rejects(bindingB.stream({ ...request, model: modelB }, () => {}));
  await bRestarted.promise;
  await store.togglePi(true);
  await stopped;
  assert.equal(store.resolve(modelB), undefined);
  await store.togglePi(false);
  assert.ok(store.resolve(modelB));
  await assert.rejects(bindingB.stream({ ...request, model: modelB }, () => {}));
  assert.equal(b.requests.length, 2);
  bLastRelease.resolve();
});

test('abort reaches the model transport and yields a native terminal message without retrying', async (t) => {
  const { promise: ready, resolve: entered } = Promise.withResolvers<void>();
  const { promise: hold, resolve: release } = Promise.withResolvers<void>();
  const mock = await createMockProvider(async () => {
    entered();
    await hold;
    return 'Late response';
  });
  const { root, paths } = createFixturePaths(mock.url);
  const adapter = await fixtureModels(paths);
  t.after(async () => {
    release();
    await adapter.close();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });

  const controller = new AbortController();
  const pending = (async () => {
    const events: LlmEvent[] = [];
    for await (const event of adapter.stream({
      model: { provider: 'local-mock', id: 'mock-model' },
      systemPrompt: '',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Wait' }], timestamp: Date.now() }],
      signal: controller.signal,
    }))
      events.push(event);
    return events;
  })();
  await ready;
  controller.abort(new Error('Cancelled'));
  const terminal = (await pending).find((event) => event.type === 'done');
  assert.ok(terminal && terminal.type === 'done');
  assert.equal(terminal.message.stopReason, 'aborted');
  assert.equal(mock.requests.length, 1);
  release();
});

test(
  'authentication queries join bounded checks without blocking edits and dispose cancelled work',
  { timeout: 15000 },
  async (t) => {
    const mock = await createMockProvider();
    const { root, paths } = createFixturePaths(mock.url);
    const runtime = new MiniHarnessRuntime(paths);
    await runtime.start();
    const credentials = new PiCredentials(runtime.ctx.harnessCredentials);
    const pi = new PiModels(credentials);
    const local = pi.create(readProviderConfiguration(paths.home));
    const { promise: hold, resolve: release } = Promise.withResolvers<void>();
    const { promise: started, resolve: entered } = Promise.withResolvers<void>();
    let check = async (_signal: AbortSignal) => {
      entered();
      await hold;
      return true;
    };
    let calls = 0;
    const errors: unknown[] = [];
    const changes: string[] = [];
    const provider = new Provider(
      {
        ...local,
        id: 'slow-auth',
        name: 'Slow auth',
        models: local.models.map((model) => ({ ...model, provider: 'slow-auth' })),
        authStatus(signal) {
          calls++;
          return check(signal);
        },
      },
      { id: 'slow-auth' },
      credentials,
      () => changes.push('auth'),
      (error) => errors.push(error),
    );
    t.after(async () => {
      release();
      await provider.close();
      await runtime.stop();
      await mock.close();
      rmSync(root, { recursive: true, force: true });
    });
    const key = (value: string) =>
      credentials.store.modify('slow-auth', async () => ({ type: 'api_key', key: value }));
    await started;
    const firstQuery = provider.available();
    let settled = false;
    void firstQuery.then(() => {
      settled = true;
    });
    await Promise.resolve();
    assert.equal(settled, false);
    release();
    assert.equal((await firstQuery)[0]?.configured, true);
    await Promise.all([provider.available(), provider.available()]);
    assert.equal(calls, 1);

    check = async (signal) => {
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
      return true;
    };
    await key('timeout-key');
    assert.equal((await provider.available())[0]?.configured, false);
    assert.ok(errors.some((error) => String(error).includes('Authentication check timed out for slow-auth')));
    await provider.available();
    assert.equal(calls, 2);

    let checking!: () => void;
    const pending = new Promise<void>((resolve) => {
      checking = resolve;
    });
    let cancelled = 0;
    check = async (signal) => {
      checking();
      await new Promise<void>((resolve) =>
        signal.addEventListener(
          'abort',
          () => {
            cancelled++;
            resolve();
          },
          { once: true },
        ),
      );
      return true;
    };
    await key('pending-key');
    const query = provider.available();
    await pending;
    check = async () => {
      throw new Error('Authentication unavailable');
    };
    changes.length = 0;
    errors.length = 0;
    await key('saved-key');
    assert.equal((await query)[0]?.configured, false);
    assert.equal(cancelled, 1);
    assert.equal(credentials.document.read('llm-pi-ai/slow-auth')?.kind, 'api-key');
    assert.ok(changes.length);
    assert.ok(changes.every((kind) => kind === 'auth'));
    assert.ok(errors.some((error) => String(error).includes('slow-auth')));
    const startedRemoval = new Promise<void>((resolve) => {
      checking = resolve;
    });
    check = async (signal) => {
      checking();
      await new Promise<void>((resolve) =>
        signal.addEventListener(
          'abort',
          () => {
            cancelled++;
            resolve();
          },
          { once: true },
        ),
      );
      return true;
    };
    await key('remove-key');
    const lastQuery = provider.available();
    await startedRemoval;
    await provider.close();
    assert.equal(cancelled, 2);
    assert.deepEqual(await lastQuery, []);
    assert.deepEqual(provider.list(), []);
  },
);
