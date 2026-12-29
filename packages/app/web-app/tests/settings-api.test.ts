import { uploadClient, fixture, editConfiguration, fixtureProfileFile } from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';

test('GUI APIs configure providers, persist keys privately, discover Skills and scope files', async (t) => {
  const { app, paths, request, mock, finish, base, headers } = await fixture(t);
  const workspaces = app.runtime.ctx.harnessWorkspaces;
  const defaultId = workspaces.defaultId!;
  const scope = '/workspaces/' + defaultId;
  const defaultPath = workspaces.get(defaultId).path;
  await request.configure(
    [{ id: 'subagents', config: { allowedModels: [{ provider: 'nonexistent', id: '' }] } }],
    400,
  );
  assert.equal(
    app.runtime.settings.plugins.find(({ id }) => id === 'subagents')?.config?.allowedModels,
    undefined,
  );
  writeFileSync(join(defaultPath, 'note.md'), 'workspace note');
  mkdirSync(join(paths.home, 'skills', 'verify'), { recursive: true });
  writeFileSync(
    join(paths.home, 'skills', 'verify', 'SKILL.md'),
    '---\nname: verify\ndescription: Verify a task\n---\n\nRead the task.',
  );
  assert.ok((await request(scope + '/skills')).body.some((s: { name: string }) => s.name === 'verify'));
  const search = await request.expect(200, scope + '/files/search?q=note');
  assert.ok(search.body.includes('note.md'));
  assert.equal((await request(scope + '/files/preview?path=note.md')).body.text, 'workspace note');
  assert.ok(
    (await request(scope + '/files/tree')).body.some(({ name }: { name: string }) => name === 'note.md'),
  );
  const credentials = await request.expect(
    200,
    scope + '/files/preview?path=' + encodeURIComponent(join(paths.home, '.credentials.yaml')),
  );
  assert.match(credentials.body.text, /refs/);
  const outer = await request.expect(
    200,
    scope + '/files/tree?path=' + encodeURIComponent(dirname(paths.cwd)),
  );
  assert.ok(outer.body.some(({ name }: { name: string }) => name === basename(paths.home)));
  await request.configure(['files', 'skills'].map((id) => ({ id, disabled: true })));
  await request.expect(404, scope + '/files/tree');
  await request.expect(404, scope + '/skills');
  const connection = { id: 'gui-test', baseUrl: mock.url, api: 'openai-completions' };
  const rejected = await request.expect(400, '/providers', 'PUT', {
    ...connection,
    key: 'gui-private-key',
    models: [{ id: 'demo', name: 'Demo', input: ['bad-private-input'] }],
  });
  for (const field of ['contextWindow', 'maxTokens', 'input[0]'])
    assert.ok(rejected.body.error.includes('models[0].' + field), rejected.body.error);
  assert.doesNotMatch(rejected.body.error, /gui-private-key|bad-private-input/);
  const discovery = await request.expect(200, '/providers/discovery', 'POST', {
    ...connection,
    key: 'gui-private-key',
  });
  assert.deepEqual(
    discovery.body.map(({ id }: { id: string }) => id),
    ['mock-model', 'discovered-model'],
  );
  assert.equal(discovery.body[1].contextWindow, 65536);
  await request.expect(503, '/providers/discovery', 'POST', {
    ...connection,
    baseUrl: mock.url + '/missing',
  });
  assert.equal(
    (await request('/providers')).body.providers.some(({ id }: { id: string }) => id === connection.id),
    false,
  );
  await request.expect(200, '/providers', 'PUT', {
    ...connection,
    create: true,
    name: 'GUI provider',
    key: 'gui-private-key',
    models: [],
  });
  const providers = await request('/providers');
  assert.doesNotMatch(JSON.stringify(providers.body), /gui-private-key/);
  const existingProvider = providers.body.providers.find(({ id }: { id: string }) => id === connection.id);
  assert.deepEqual(existingProvider.models, []);
  await request.expect(200, '/providers', 'PUT', {
    ...connection,
    version: existingProvider.version,
    name: 'Edited GUI provider',
    models: [{ ...discovery.body[0], id: 'gui-model', input: ['text', 'image'] }],
  });
  const model = { provider: 'gui-test', id: 'gui-model' };
  assert.equal((await editConfiguration(request, 'theme', { appearance: 'lavender' })).status, 400);
  assert.equal((await editConfiguration(request, 'theme', { model: { provider: '', id: '' } })).status, 400);
  assert.equal((await editConfiguration(request, 'files', {})).status, 404);
  const bootstrap = await request('/bootstrap');
  assert.equal(bootstrap.body.settings.theme.config.appearance, 'system');
  assert.equal(JSON.stringify(bootstrap.body).includes('gui-private-key'), false);
  assert.ok(readFileSync(join(paths.home, '.credentials.yaml'), 'utf8').includes('gui-private-key'));
  const { body: session } = await request('/sessions', 'POST', {});
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFElEQVR4nGPUCIhigAEmBiSAmwMAKdYA2gR3lpgAAAAASUVORK5CYII=';
  const uploads = uploadClient({ base, headers });
  const payloads = [
    { name: 'one.png', mimeType: 'image/png', bytes: Buffer.from(png, 'base64') },
    { name: 'note.md', mimeType: 'text/plain', bytes: Buffer.from('ATTACHED CONTENT') },
    ...Array.from({ length: 7 }, (_, index) => ({
      name: 'parts-' + index + '.txt',
      mimeType: 'text/plain',
      bytes: Buffer.from(String(index)),
    })),
    { name: 'large.bin', mimeType: 'application/octet-stream', bytes: Buffer.alloc(21 * 1024 * 1024, 0x3a) },
  ];
  const { references } = await uploads.attach(
    { workspaceId: session.workspaceId, sessionId: session.id },
    payloads,
  );
  await request.expect(
    202,
    '/sessions/' + session.id + '/runs',
    'POST',
    { target: { leafId: null }, message: 'Read the image and text', model, references },
    uploads.credential,
  );
  assert.equal((await finish(session.id)).body.run.state, 'completed');
  assert.deepEqual((await request('/models')).body.recent, model);
  assert.doesNotMatch(JSON.stringify(mock.requests.at(-1)), /ATTACHED CONTENT/);
  assert.match(JSON.stringify(mock.requests.at(-1)), /note\.md/);
  assert.match(JSON.stringify(mock.requests.at(-1)), /image_url/);
  const history = (await request('/sessions/' + session.id + '/history')).body;
  const user = history.timeline.find((message: { role: string }) => message.role === 'user');
  assert.doesNotMatch(JSON.stringify(user), new RegExp(png.slice(0, 32)));
  const files = user.parts.attachments;
  assert.deepEqual(
    files.map(({ name, mimeType }: { name: string; mimeType: string }) => ({ name, mimeType })),
    payloads.map(({ name, mimeType }) => ({ name, mimeType })),
  );
  for (const [index, file] of files.entries()) {
    const { bytes } = payloads[index]!;
    assert.equal(file.size, bytes.length);
    const response = await uploads.request('/sessions/' + session.id + '/attachments/' + file.id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-length'), String(bytes.length));
    const digest = createHash('sha256');
    const reader = response.body!.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      digest.update(value);
    }
    assert.equal(digest.digest('hex'), createHash('sha256').update(bytes).digest('hex'));
  }
  const { body: sibling } = await request('/sessions', 'POST', {});
  assert.equal(
    (await uploads.request('/sessions/' + sibling.id + '/attachments/' + files[0].id)).status,
    404,
  );
  assert.equal(user.text, 'Read the image and text');
  assert.doesNotMatch(JSON.stringify(user), /ATTACHED CONTENT/);
  assert.equal((await request('/sessions/' + session.id)).body.title, 'Read the image and text');
  assert.equal(
    (await request('/sessions/' + session.id, 'PATCH', { title: 'Renamed task' })).body.title,
    'Renamed task',
  );
  assert.deepEqual(
    (await request('/sessions/search?q=Read%20the%20image')).body.map(({ id }: { id: string }) => id),
    [session.id],
    'Content search must not depend on title',
  );
  assert.deepEqual((await request('/sessions/search?q=unmatched-phrase')).body, []);
  const ctx = app.runtime.ctx;
  const failObserver = ctx.on(
    'models/catalog-changed',
    () => {
      throw new Error('Broken catalog observer');
    },
    { prepend: true },
  );
  try {
    const directory = await ctx.harnessProviderAdministration.directory();
    const { id, version } = directory.providers.find(({ id }) => id === connection.id)!;
    await request.expect(200, '/providers', 'DELETE', { id, version });
  } finally {
    failObserver();
  }
  assert.deepEqual((await request('/models')).body.recent, null);
  assert.deepEqual(
    parse(readFileSync(fixtureProfileFile(paths.home), 'utf8')).find(
      (row: { id: string }) => row.id === 'recent-model',
    ).config.model,
    model,
  );
  assert.equal(
    (await request('/providers')).body.providers.some(
      (provider: { id: string }) => provider.id === 'gui-test',
    ),
    false,
  );
  assert.equal(
    readFileSync(join(paths.home, '.credentials.yaml'), 'utf8').includes('gui-private-key'),
    false,
  );
  const afterHistory = await request.expect(200, '/sessions/' + session.id + '/history');
  assert.deepEqual(afterHistory.body.timeline, history.timeline);
  await request.expect(200, '/sessions/delete', 'POST', { ids: [session.id] });
  await request.expect(404, '/sessions/' + session.id + '/attachments/' + files[0].id);
});
