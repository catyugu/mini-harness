import { draftSizes, uploadClient, uploadSelection } from '../support/uploads.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, existsSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { createServer, request as httpRequest } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { runTool } from '@mini-harness/tools/execution';
import type { AddressInfo } from 'node:net';

import { fixture, editConfiguration, waitUntil } from '../support/api-fixture.ts';
import { fixtureProfileFile } from '../support/mock-provider.ts';
import { parse } from 'yaml';

test('GUI APIs configure providers, persist keys privately, discover Skills and scope files', async (t) => {
  const { app, paths, request, mock, finish, base, headers } = await fixture(t);
  const workspaces = app.runtime.ctx.harnessWorkspaces;
  const defaultId = workspaces.defaultId!;
  const scope = '/workspaces/' + defaultId;
  const defaultPath = workspaces.get(defaultId).path;
  const invalidChildModel = await request('/settings', 'PATCH', {
    patches: [{ id: 'subagents', config: { allowedModels: [{ provider: 'nonexistent', id: '' }] } }],
  });
  assert.equal(invalidChildModel.status, 400, JSON.stringify(invalidChildModel.body));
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
  const search = await request(scope + '/files/search?q=note');
  assert.equal(search.status, 200, JSON.stringify(search.body));
  assert.ok(search.body.includes('note.md'));
  assert.equal((await request(scope + '/files/preview?path=note.md')).body.text, 'workspace note');
  assert.ok(
    (await request(scope + '/files/tree')).body.some(({ name }: { name: string }) => name === 'note.md'),
  );
  const credentials = await request(
    scope + '/files/preview?path=' + encodeURIComponent(join(paths.home, '.credentials.yaml')),
  );
  assert.equal(credentials.status, 200, JSON.stringify(credentials.body));
  assert.match(credentials.body.text, /refs/);
  const outer = await request(scope + '/files/tree?path=' + encodeURIComponent(dirname(paths.cwd)));
  assert.equal(outer.status, 200, JSON.stringify(outer.body));
  assert.ok(outer.body.some(({ name }: { name: string }) => name === basename(paths.home)));
  assert.equal(
    (
      await request('/settings', 'PATCH', {
        patches: [
          { id: 'files', disabled: true },
          { id: 'skills', disabled: true },
        ],
      })
    ).status,
    200,
  );
  assert.equal((await request(scope + '/files/tree')).status, 404);
  assert.equal((await request(scope + '/skills')).status, 404);
  const connection = { id: 'gui-test', baseUrl: mock.url, api: 'openai-completions' };
  const discovery = await request('/providers/discovery', 'POST', { ...connection, key: 'gui-private-key' });
  assert.equal(discovery.status, 200, JSON.stringify(discovery.body));
  assert.deepEqual(
    discovery.body.map(({ id }: { id: string }) => id),
    ['mock-model', 'discovered-model'],
  );
  assert.equal(discovery.body[1].contextWindow, 65536);
  assert.equal(
    (
      await request('/providers/discovery', 'POST', {
        ...connection,
        baseUrl: mock.url + '/missing',
      })
    ).status,
    503,
  );
  assert.equal(
    (await request('/providers')).body.providers.some(({ id }: { id: string }) => id === connection.id),
    false,
  );
  const created = await request('/providers', 'PUT', {
    ...connection,
    create: true,
    name: 'GUI provider',
    key: 'gui-private-key',
    models: [],
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const providers = await request('/providers');
  assert.doesNotMatch(JSON.stringify(providers.body), /gui-private-key/);
  assert.deepEqual(
    providers.body.providers.find(({ id }: { id: string }) => id === connection.id).models,
    [],
  );
  const existingProvider = providers.body.providers.find(({ id }: { id: string }) => id === connection.id);
  const save = await request('/providers', 'PUT', {
    ...connection,
    version: existingProvider.version,
    name: 'Edited GUI provider',
    models: [{ ...discovery.body[0], id: 'gui-model', input: ['text', 'image'] }],
  });
  assert.equal(save.status, 200, JSON.stringify(save.body));
  const model = { provider: 'gui-test', id: 'gui-model' };
  assert.equal((await editConfiguration(request, 'theme', { appearance: 'lavender' })).status, 400);
  assert.equal((await editConfiguration(request, 'theme', { model: { provider: '', id: '' } })).status, 400);
  assert.equal((await editConfiguration(request, 'files', {})).status, 404);
  assert.equal((await request('/bootstrap')).body.settings.theme.config.appearance, 'system');
  const bootstrap = await request('/bootstrap');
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
  const { draftId, references } = await uploads.attach(
    { workspaceId: session.workspaceId, sessionId: session.id },
    payloads,
  );
  assert.equal(
    (
      await request(
        '/sessions/' + session.id + '/runs',
        'POST',
        {
          target: { leafId: null },
          message: 'Read the image and text',
          model,
          draftId,
          references,
        },
        uploads.credential,
      )
    ).status,
    202,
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
    assert.equal(
      (
        await request(
          '/providers',
          'DELETE',
          await (async () => {
            const provider = (await app.runtime.ctx.harnessProviderAdministration.directory()).providers.find(
              ({ id }) => id === 'gui-test',
            )!;
            return { id: provider.id, version: provider.version };
          })(),
        )
      ).status,
      200,
    );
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
  const afterHistory = await request('/sessions/' + session.id + '/history');
  assert.equal(afterHistory.status, 200);
  assert.deepEqual(afterHistory.body.timeline, history.timeline);
  assert.equal((await request('/sessions/delete', 'POST', { ids: [session.id] })).status, 200);
  assert.equal((await request('/sessions/' + session.id + '/attachments/' + files[0].id)).status, 404);
});

test('a trusted gateway can forward plugin routes without an additional host allowlist', async (t) => {
  const { app } = await fixture(t);
  const ctx = app.runtime.ctx;
  const release = ctx.harnessRoutes.raw('POST', '/api/extension/ping', async ({ body }) => ({
    received: await body(),
  }));
  const signal = new AbortController();
  let origin = '';
  const gateway = createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer gateway-token') {
      res.writeHead(401).end();
      return;
    }
    void ctx.harnessNetwork.forward(req, res, { origin, signal: signal.signal });
  });
  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + (gateway.address() as AddressInfo).port;
  t.after(async () => {
    signal.abort();
    gateway.closeAllConnections();
    await new Promise<void>((resolve) => gateway.close(() => resolve()));
    await release();
  });
  const send = (path: string, headers: Record<string, string> = {}) =>
    fetch(origin + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ value: 42 }),
    });
  assert.equal((await send('/api/extension/ping')).status, 401);
  const headers = { authorization: 'Bearer gateway-token' };
  const result = await send('/api/extension/ping', headers);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { received: { value: 42 } });
  assert.equal(
    (await send('/api/extension/ping', { ...headers, origin: 'https://example.invalid' })).status,
    403,
  );
  assert.equal((await send('/api/shutdown', headers)).status, 403);
});

test('unbound conversations use the startup directory and read committed uploads', async (t) => {
  const bytes = Buffer.from('workspace-free attachment');
  const attachmentId = createHash('sha256').update(bytes).digest('hex');
  let path = '';
  const { request, finish, mock, app, paths, base, headers } = await fixture(t, ({ messages }) => {
    if (messages.at(-1)?.role === 'tool') return 'Read complete';
    const prompt = messages
      .filter(({ role }) => role === 'user')
      .map(({ content }) => content)
      .join('\n');
    const match = /Read-only original uploads[^\n]*\n("(?:[^"\\]|\\.)*")/.exec(prompt);
    assert.ok(match, 'The model must receive only its own original paths');
    path = JSON.parse(match[1]!);
    return { tool: 'read', args: { path } };
  });
  const { body: session, status } = await request('/sessions', 'POST', { workspaceId: null });
  assert.equal(status, 201);
  assert.equal(session.workspaceId, null);
  writeFileSync(join(paths.cwd, 'AGENTS.md'), 'Startup directory instructions');
  const uploads = uploadClient({ base, headers });
  const target = { workspaceId: null, sessionId: session.id };
  const staged = () => draftSizes(paths.home);
  const draftId = randomUUID();
  const note = await uploads.put(draftId, target, { name: 'note.txt', mimeType: 'text/plain', bytes }, 0);
  const same = await uploads.put(draftId, target, { name: 'copy.txt', mimeType: 'text/plain', bytes }, 1);
  assert.deepEqual(staged(), [bytes.length], 'same-content staged files share one original');
  const selector = uploadSelection(draftId, [note]);
  const messageId = 'streaming-fixture';
  const submit = (credential = uploads.credential, input = selector, id = session.id) =>
    request(
      '/sessions/' + id + '/runs',
      'POST',
      { target: { leafId: null }, message: 'Read attachment', messageId, ...input },
      credential,
    );
  const another = uploadClient({ base, headers });
  assert.equal((await another.request(uploads.path(draftId, same.itemId), { method: 'DELETE' })).status, 403);
  assert.equal((await submit(another.credential)).status, 403);
  assert.equal((await submit(uploads.credential, { ...selector, draftId: randomUUID() })).status, 403);
  const { body: sibling } = await request('/sessions', 'POST', { workspaceId: null });
  assert.equal((await submit(uploads.credential, selector, sibling.id)).status, 403);
  assert.equal((await uploads.request(uploads.path(draftId, same.itemId), { method: 'DELETE' })).status, 200);
  assert.equal((await uploads.request(uploads.path(draftId, same.itemId), { method: 'DELETE' })).status, 200);

  for (const action of ['remove', 'disconnect']) {
    const id = randomUUID();
    const path = uploads.path(draftId, id);
    const size = 4 * 1024 * 1024;
    const partial = Buffer.alloc(128 * 1024, 0x6a);
    const req = httpRequest(base + '/api' + path, {
      method: 'PUT',
      headers: uploads.fileHeaders(
        { name: action + '.bin', mimeType: 'application/octet-stream', size },
        target,
        2,
      ),
    });
    const closed = new Promise<void>((resolve) => req.once('close', resolve));
    req.on('error', () => {}); // The selected request is deliberately disconnected.
    req.on('response', (response) => response.resume());
    try {
      req.write(partial);
      await waitUntil(staged, (sizes) => sizes.includes(partial.length));
      assert.equal((await submit()).status, 409, 'cannot accept input while one file is incomplete');
      if (action === 'remove') assert.equal((await uploads.request(path, { method: 'DELETE' })).status, 200);
      else req.destroy();
      await closed;
      assert.deepEqual(await waitUntil(staged, (sizes) => sizes.length === 1), [bytes.length]);
      assert.equal((await uploads.request(path, { method: 'DELETE' })).status, 200);
    } finally {
      req.destroy();
    }
  }
  assert.equal(mock.requests.length, 0, 'uploading did not send a model request');
  const rejected = await request(
    '/sessions/' + session.id + '/runs',
    'POST',
    {
      target: { leafId: null },
      message: 'Invalid model',
      messageId,
      model: { provider: 'missing', id: 'absent' },
      ...selector,
    },
    uploads.credential,
  );
  assert.equal(rejected.status, 400);
  assert.equal(
    (await uploads.request('/sessions/' + session.id + '/attachments/' + attachmentId)).status,
    404,
  );
  const lost = new AbortController();
  const detach = app.runtime.ctx.on('session/changed', ({ id, commit }) => {
    if (
      id === session.id &&
      commit?.entry.type === 'plugin-record' &&
      commit.entry.key === 'input:' + messageId
    )
      lost.abort(new Error('Intentionally dropped reply'));
  });
  try {
    await assert.rejects(
      uploads.request('/sessions/' + session.id + '/runs', {
        method: 'POST',
        body: JSON.stringify({
          target: { leafId: null },
          message: 'Read attachment',
          messageId,
          ...selector,
        }),
        signal: lost.signal,
      }),
      /Intentionally dropped reply/,
    );
  } finally {
    detach();
  }
  assert.equal((await finish(session.id)).body.run.state, 'completed');
  assert.equal(
    (await uploads.request(uploads.path(draftId) + '/keep-alive', { method: 'POST' })).status,
    200,
    'a lost response does not close the draft',
  );
  const repeated = await submit();
  assert.equal(repeated.status, 202);
  assert.equal(repeated.body.messageId, messageId);
  const replay = await request(
    '/sessions/' + session.id + '/runs',
    'POST',
    {
      target: { leafId: (await request('/sessions/' + session.id + '/history')).body.leafId },
      message: 'Second use',
      messageId: 'distinct-followup',
      ...selector,
    },
    uploads.credential,
  );
  assert.equal(replay.status, 409, 'the same open draft cannot feed another message');
  assert.equal((await uploads.request(uploads.path(draftId), { method: 'DELETE' })).status, 200);
  assert.equal((await submit()).body.messageId, messageId, 'a closed draft cannot break a durable replay');
  assert.deepEqual(await waitUntil(staged, (sizes) => !sizes.length), []);
  const { body: history } = await request('/sessions/' + session.id + '/history');
  assert.equal(history.timeline.filter(({ role }: { role?: string }) => role === 'user').length, 1);
  assert.match(JSON.stringify(mock.requests[0]), /Startup directory instructions/);
  assert.match(JSON.stringify(mock.requests[0]), new RegExp(attachmentId));
  assert.doesNotMatch(JSON.stringify(mock.requests[0]), /workspace-free attachment/);
  assert.match(JSON.stringify(mock.requests.at(-1)), /workspace-free attachment/);

  const { harnessSessions: sessions, harnessProfileScopes } = app.runtime.ctx;
  const caller = await harnessProfileScopes.resolve(`session:${session.id}`);
  const write = caller
    .get('harnessTools')
    ?.list(session.id)
    .find(({ name }) => name === 'write');
  assert.ok(write);
  await runTool(write, 'unbound-write', { path: 'created.txt', content: 'written' });
  assert.equal(readFileSync(join(paths.cwd, 'created.txt'), 'utf8'), 'written');
  const fork = await sessions.fork({ sessionId: session.id, entryId: history.leafId });
  const sourcePath = path;
  const continued = await request('/sessions/' + fork.id + '/runs', 'POST', {
    target: { leafId: history.leafId },
    message: 'Read again',
  });
  assert.equal(continued.status, 202);
  assert.equal((await finish(fork.id)).body.run.state, 'completed');
  assert.equal(path, sourcePath);
  assert.equal(statSync(path).nlink, 1);
  assert.equal(readFileSync(path, 'utf8'), 'workspace-free attachment');

  const download = (id: string) => uploads.request('/sessions/' + id + '/attachments/' + attachmentId);
  const bytesOf = async (id: string) => Buffer.from(await (await download(id)).arrayBuffer());
  sessions.log(sibling.id).append({
    type: 'plugin-record',
    namespace: 'plugin:fixture',
    data: { attachments: [note.file] },
  });
  assert.equal((await download(sibling.id)).status, 404);
  assert.deepEqual(
    (await request('/sessions/export', 'POST', { ids: [sibling.id] })).body.sessions[0].attachments,
    {},
  );
  assert.equal(
    (await fetch(base + '/api/sessions/' + session.id + '/attachments/' + attachmentId)).status,
    401,
  );
  const siblingDraft = randomUUID();
  const survivorDraft = randomUUID();
  const pending = await uploads.put(
    siblingDraft,
    { workspaceId: null, sessionId: sibling.id },
    { name: 'abandoned.txt', mimeType: 'text/plain', bytes: Buffer.from('pending sibling') },
    0,
  );
  const survivor = await uploads.put(
    survivorDraft,
    { workspaceId: app.runtime.ctx.harnessWorkspaces.defaultId! },
    { name: 'survivor.txt', mimeType: 'text/plain', bytes },
    0,
  );
  assert.equal(survivor.file.id, attachmentId);
  assert.deepEqual(staged(), [pending.file.size], 'a saved original does not need another staged copy');
  assert.equal((await request('/sessions/delete', 'POST', { ids: [sibling.id] })).status, 200);
  assert.deepEqual(await waitUntil(staged, (sizes) => !sizes.length), []);
  assert.equal(
    (await uploads.request(uploads.path(survivorDraft) + '/keep-alive', { method: 'POST' })).status,
    200,
  );
  assert.equal(readFileSync(path, 'utf8'), 'workspace-free attachment');
  const independent = await sessions.create({ workspaceId: null });
  const { draftId: copy, receipts } = await uploads.attach({ workspaceId: null, sessionId: independent.id }, [
    { name: 'independent.webm', mimeType: 'video/webm', bytes },
  ]);
  const accepted = await submit(uploads.credential, uploadSelection(copy, receipts), independent.id);
  assert.equal(accepted.status, 202);
  assert.equal((await finish(independent.id)).body.run.state, 'completed');
  assert.equal(path, sourcePath);
  assert.equal((await request('/sessions/delete', 'POST', { ids: [session.id] })).status, 200);
  assert.equal((await download(session.id)).status, 404);
  assert.deepEqual(await bytesOf(fork.id), bytes);
  await sessions.delete([fork.id]);
  assert.deepEqual(await bytesOf(independent.id), bytes);
  await sessions.delete([independent.id]);
  assert.equal((await download(independent.id)).status, 404);
  assert.equal((await uploads.request(uploads.path(survivorDraft), { method: 'DELETE' })).status, 200);
  assert.ok(existsSync(sourcePath), 'a shared object is not swept on draft or session deletion');
  assert.deepEqual(await waitUntil(staged, (sizes) => !sizes.length), []);
});
