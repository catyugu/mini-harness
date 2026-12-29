import {
  createTestHome,
  sendRun,
  expectPresent,
  MiniHarnessRuntime,
  fixtureProfileFile,
  readProviderConfiguration,
  writeProviderConfiguration,
} from '@mini-harness/test-support';

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { writeAtomic } from '@mini-harness/file-io';

test('Pi provider edits retain private source expressions and persist the ordered catalog through restart', async (t) => {
  const { mock, paths, close: closeHome } = await createTestHome();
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
    await closeHome();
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
