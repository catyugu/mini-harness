import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { PiModels } from '../src/server/pi-adapter.ts';
import { PiCredentials } from '../src/server/credentials.ts';
import { Provider } from '../src/server/provider.ts';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import { MiniHarnessRuntime } from '../../../../test/support/profile.ts';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';
import { CredentialDocument } from '@mini-harness/plugin-api/credentials';
import {
  createFixturePaths,
  createMockProvider,
  fixtureProfileFile,
  readProviderConfiguration,
} from '../../../../test/support/mock-provider.ts';
import { parseProvider } from '../src/server/provider-settings.ts';
import type { LlmEvent, LlmRequest, NativeMessage } from '@mini-harness/llm/api';

async function fixtureModels(paths: Paths) {
  const runtime = new MiniHarnessRuntime(paths);
  await runtime.start();
  const ctx = runtime.ctx;
  const administration = ctx.harnessProviderAdministration;
  return {
    close: () => runtime.stop(),
    list: () => ctx.harnessModels.list(),
    resolve: (choice: ModelChoice) => ctx.harnessModels.resolve(choice),
    available: () => ctx.harnessModels.available(),
    providers: () => administration.providers(),
    defaultModels: (id: string) => administration.defaultModels(id),
    async definition(choice: ModelChoice) {
      const info = (await administration.providers()).find(({ id }) => id === choice.provider);
      const config = info && ctx.harnessLoader.get(info.entryId)?.fiber?.effectiveConfig;
      if (!config) return;
      return ctx.harnessPiModels.create(parseProvider(config)).models.find(({ id }) => id === choice.id);
    },
    async saveProvider(input: Record<string, unknown>) {
      const info = (await administration.providers()).find(({ id }) => id === input.id);
      return administration.saveProvider({ entryId: info?.entryId, version: info?.version, ...input });
    },
    async removeProvider(input: { id: string }) {
      const info = (await administration.providers()).find(({ id }) => id === input.id);
      return administration.removeProvider({ entryId: info?.entryId, version: info?.version, ...input });
    },
    async discoverModels(input: Record<string, unknown>, signal: AbortSignal) {
      const info = (await administration.providers()).find(({ id }) => id === input.id);
      return administration.discoverModels({ entryId: info?.entryId, ...input }, signal);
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
    reasoning: true,
    thinkingLevelMap: { minimal: null, xhigh: 'max' },
    cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
  };
  await assert.rejects(
    adapter.saveProvider({ ...edit, models: [{ ...advanced, thinkingLevelMap: { high: 5 } }] }),
    /Invalid thinking level map/,
  );
  await assert.rejects(
    adapter.saveProvider({
      ...edit,
      api: 'google-generative-ai',
      models: [{ ...advanced, compat: { supportsDeveloperRole: false } }],
    }),
    /Unsupported compatibility settings/,
  );
  await adapter.saveProvider({
    ...edit,
    models: [{ ...advanced, compat: { supportsDeveloperRole: false } }],
  });

  const restored = (await adapter.providers()).find(({ id }) => id === choice.provider)?.models[0];
  assert.ok(restored);
  assert.deepEqual(restored.thinkingLevelMap, advanced.thinkingLevelMap);
  assert.deepEqual(restored.cost, advanced.cost);
  assert.deepEqual(restored.compat, { supportsDeveloperRole: false });
  assert.deepEqual(adapter.resolve(choice)?.capabilities?.thinkingLevels, [
    'off',
    'low',
    'medium',
    'high',
    'xhigh',
  ]);
  const selected = await adapter.definition(choice);
  assert.equal(selected?.api, 'openai-responses');
  assert.equal(selected?.baseUrl, mock.url + '/new');
});

test('model discovery prefers the draft key and reuses the saved key for a changed connection', async (t) => {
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
});

test('provider cards report adapter, saved configuration, API keys and readiness independently', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const credentials = new PiCredentials(new CredentialDocument(join(paths.home, '.credentials.yaml')));
  const refs = new Map([['LOCAL_MOCK_API_KEY', 'fixture-environment-key']]);
  t.mock.method(credentials.document, 'resolve', (name: string) => refs.get(name));
  const pi = new PiModels(credentials);
  const providers: Provider[] = [];
  t.after(async () => {
    await Promise.all(providers.map((provider) => provider.close()));
    await credentials.close();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  async function describe(config: Parameters<typeof pi.create>[0]) {
    const provider = new Provider(
      pi.create(config),
      config,
      credentials,
      () => {},
      (error) => {
        throw error;
      },
    );
    providers.push(provider);
    await provider.available();
    return provider.info(config.id, 'fixture-version');
  }
  const template = readProviderConfiguration(paths.home);
  const saved = await describe({ ...template, id: 'unauthenticated-route', apiKeyEnv: 'ABSENT_KEY' });
  const environment = await describe({ ...template, id: 'environment-route' });
  assert.equal(saved.adapter, 'llm-pi-ai');
  assert.equal(environment.adapter, saved.adapter);
  assert.notEqual(environment.id, saved.id);
  assert.deepEqual(
    [saved.configured, saved.ready, saved.keyConfigured, saved.storedCredential],
    [true, false, false, false],
  );
  assert.deepEqual(
    [environment.configured, environment.ready, environment.keyConfigured, environment.storedCredential],
    [true, true, true, false],
  );
  await credentials.store.modify('openai', async () => ({
    type: 'oauth',
    refresh: 'fixture-refresh',
    access: 'fixture-access',
    expires: Date.now() + 3600000,
  }));
  const oauth = await describe({ id: 'openai' });
  assert.deepEqual(
    [oauth.configured, oauth.ready, oauth.keyConfigured, oauth.storedCredential],
    [true, true, false, true],
  );
  refs.set('OPENAI_API_KEY', 'independent-environment-key');
  const both = await providers.at(-1)!.info('openai', 'fixture-version');
  assert.equal(both.keyConfigured, true);
  assert.equal(both.ready, true);
  assert.doesNotMatch(
    JSON.stringify([saved, environment, oauth, both]),
    /fixture-environment-key|fixture-refresh|fixture-access|independent-environment-key/,
  );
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
    adapter.saveProvider({ id: 'openai', key: 'first-secret' }),
    adapter.saveProvider({ id: 'anthropic', key: 'second-secret' }),
  ]);
  const saved = parse(readFileSync(join(paths.home, '.credentials.yaml'), 'utf8'));
  assert.equal(saved.records['llm-pi-ai/openai'].key, 'first-secret');
  assert.equal(saved.records['llm-pi-ai/anthropic'].key, 'second-secret');
  if (process.platform !== 'win32')
    assert.equal(statSync(join(paths.home, '.credentials.yaml')).mode & 0o777, 0o600);
  assert.doesNotMatch(JSON.stringify(await adapter.providers()), /first-secret|second-secret/);
  const replacement = await fixtureModels(paths);

  await replacement.available();
  const openai = (await replacement.providers()).find(({ id }) => id === 'openai');
  assert.ok(openai?.ready && openai.configured && openai.keyConfigured && openai.storedCredential);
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
  assert.ok(
    removed &&
      !removed.enabled &&
      !removed.ready &&
      removed.configured &&
      removed.keyConfigured &&
      removed.storedCredential,
  );
  assert.equal(removed.entryId, openai.entryId);
  assert.equal(
    replacement.list().some(({ provider }) => provider === 'openai'),
    false,
  );
  await replacement.saveProvider({ id: 'openai', version: removed.version });
  await replacement.available();
  const restored = (await replacement.providers()).find(({ id }) => id === 'openai');
  assert.ok(
    restored?.enabled &&
      restored.ready &&
      restored.configured &&
      restored.keyConfigured &&
      restored.storedCredential,
  );
  assert.equal(restored.entryId, removed.entryId);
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

  const file = join(paths.home, '.credentials.yaml');
  writeFileSync(
    file,
    `version: 1
records:
  llm-pi-ai/openai: &shared { kind: api-key, key: first-secret }
  llm-pi-ai/anthropic: *shared
`,
  );
  const document = new CredentialDocument(file);
  document.write('llm-pi-ai/openai', { kind: 'api-key', key: 'changed-secret' });
  assert.deepEqual(new CredentialDocument(file).read('llm-pi-ai/anthropic'), {
    kind: 'api-key',
    key: 'first-secret',
  });
  writeFileSync(file, 'version: 1\nrecords: [must-not-appear-in-diagnostics\n');
  assert.throws(
    () => new CredentialDocument(file),
    (error: Error) =>
      /Invalid credential YAML/.test(error.message) &&
      !error.message.includes('must-not-appear-in-diagnostics'),
  );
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

  await store.saveProvider({ id, baseUrl: mock.url, key: 'groq-local-key', models: [] });
  assert.deepEqual((await store.providers()).find((provider) => provider.id === id)?.models, []);
  assert.equal(store.resolve({ provider: id, id: first.id }), undefined);
  const model = { provider: id, id: 'registered-model' };
  await store.saveProvider({
    id,
    baseUrl: mock.url,
    models: [{ ...first, id: model.id, contextWindow: 32768, maxTokens: 1024 }],
  });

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
  const expected = await store.definition(restoredChoice);
  assert.ok(expected);
  assert.equal(expected.provider, id);
  assert.equal('models' in expected || 'authStatus' in expected || 'key' in expected, false);

  assert.deepEqual(await store.definition(restoredChoice), expected);
  assert.equal(expected?.contextWindow, original.contextWindow);

  const partial = { id: original.id, templateId: original.id };
  await assert.rejects(store.saveProvider({ id, models: [partial] }), /Missing model display name/);
  assert.throws(() => parseProvider({ id, models: [partial] }), /Missing model display name/);
  assert.deepEqual(await store.definition(restoredChoice), expected);
  await store.saveProvider({ id, baseUrl: '' });
  const restored = (await store.providers()).find((provider) => provider.id === id);
  assert.ok(restored && restored.storedCredential && !restored.custom);
  assert.equal(restored.baseUrl, restored.defaultBaseUrl);
  assert.deepEqual(restored.models, defaults);
  assert.equal(store.resolve(model), undefined);
});

test('invalid provider refresh leaves the working catalog intact and unsupported images never issue a request', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const adapter = await fixtureModels(paths);
  t.after(async () => {
    await adapter.close();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });

  const model = { provider: 'local-mock', id: 'mock-model' };
  const config = readProviderConfiguration(paths.home);
  config.apiKeyEnv = '!run-a-command';
  assert.throws(() => parseProvider(config), /credential reference/);
  assert.deepEqual(adapter.resolve(model)?.model, model);
  await assert.rejects(async () => {
    for await (const _ of adapter.stream({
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
  assert.equal(mock.requests.length, 0);
});

test('abort reaches the model transport and yields a native terminal message without retrying', async (t) => {
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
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
    const credentials = new PiCredentials(new CredentialDocument(join(paths.home, '.credentials.yaml')));
    const pi = new PiModels(credentials);
    const local = pi.create(readProviderConfiguration(paths.home));
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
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
      await credentials.close();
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
    assert.ok((await provider.info('slow', 'version')).storedCredential);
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
