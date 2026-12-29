import { transferSizes, holdUpload } from './transfers.ts';
import { uploadClient, fixture, waitUntil } from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { runTool } from '@mini-harness/tool-invocation';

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
    const match = /Read-only attachments:\n"[^"]+": ("(?:[^"\\]|\\.)*")/.exec(prompt);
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
  const transfers = () => transferSizes(paths.home);
  const draftId = randomUUID();
  const note = await uploads.put(draftId, target, { name: 'note.txt', mimeType: 'text/plain', bytes }, 0);
  const same = await uploads.put(draftId, target, { name: 'copy.txt', mimeType: 'text/plain', bytes }, 1);
  assert.deepEqual(transfers(), []);
  assert.equal(app.runtime.ctx.harnessAttachments.stat(attachmentId)?.size, bytes.length);
  let selector = await uploads.reference(draftId);
  const messageId = 'streaming-fixture';
  const runs = (id: string) => '/sessions/' + id + '/runs';
  const payload = (input = selector) => ({
    target: { leafId: null },
    message: '',
    messageId,
    ...input,
  });
  const submit = (credential = uploads.credential, input = selector, id = session.id) =>
    request(runs(id), 'POST', payload(input), credential);
  const another = uploadClient({ base, headers });
  assert.equal((await another.request(uploads.path(draftId, same.itemId), { method: 'DELETE' })).status, 403);
  assert.equal((await submit(another.credential)).status, 403);
  assert.equal(
    (
      await submit(uploads.credential, {
        references: { attachments: selector.references.attachments.replace(draftId, randomUUID()) },
      })
    ).status,
    403,
  );
  const { body: sibling } = await request('/sessions', 'POST', { workspaceId: null });
  assert.equal((await submit(uploads.credential, selector, sibling.id)).status, 403);
  const remove = (path: string) => uploads.request(path, { method: 'DELETE' });
  for (let attempt = 0; attempt < 2; attempt++)
    assert.equal((await remove(uploads.path(draftId, same.itemId))).status, 200);

  assert.equal((await submit()).status, 409, 'a changed manifest cannot be submitted under its old proof');
  selector = await uploads.reference(draftId);

  for (const action of ['remove', 'disconnect']) {
    const id = randomUUID();
    const path = uploads.path(draftId, id);
    const size = 4 * 1024 * 1024;
    const partial = Buffer.alloc(128 * 1024, 0x6a);
    const headers = uploads.fileHeaders(
      { name: action + '.bin', mimeType: 'application/octet-stream', size },
      2,
    );
    const { request: req, closed } = holdUpload(base + '/api' + path, headers, partial);
    try {
      await waitUntil(transfers, (sizes) => sizes.includes(partial.length));
      assert.equal((await submit()).status, 409, 'cannot accept input while one file is incomplete');
      if (action === 'remove') assert.equal((await remove(path)).status, 200);
      else req.destroy();
      await closed;
      assert.deepEqual(await waitUntil(transfers, (sizes) => !sizes.length), []);
      assert.equal((await remove(path)).status, 200);
    } finally {
      req.destroy();
    }
  }
  assert.equal(mock.requests.length, 0, 'uploading did not send a model request');
  await request.expect(
    400,
    runs(session.id),
    'POST',
    { ...payload(), message: 'Invalid model', model: { provider: 'missing', id: 'absent' } },
    uploads.credential,
  );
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
      uploads.request(runs(session.id), {
        method: 'POST',
        body: JSON.stringify(payload()),
        signal: lost.signal,
      }),
      /Intentionally dropped reply/,
    );
  } finally {
    detach();
  }
  assert.equal((await finish(session.id)).body.run.state, 'completed');
  assert.equal(
    (await uploads.request(uploads.path(draftId))).status,
    200,
    'a lost response does not close the draft',
  );
  const repeated = await submit();
  assert.equal(repeated.status, 202);
  assert.equal(repeated.body.messageId, messageId);
  assert.equal((await submit(another.credential)).status, 409, 'a different client cannot replay it');
  const replay = await request(
    runs(session.id),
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
  assert.deepEqual(await waitUntil(transfers, (sizes) => !sizes.length), []);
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
  await request.expect(202, '/sessions/' + fork.id + '/runs', 'POST', {
    target: { leafId: history.leafId },
    message: 'Read again',
  });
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
  assert.deepEqual((await request('/sessions/export', 'POST', { ids: [sibling.id] })).body.attachments, {});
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
  await request.expect(200, '/sessions/delete', 'POST', { ids: [sibling.id] });
  assert.equal(app.runtime.ctx.harnessAttachments.stat(pending.file.id)?.size, pending.file.size);
  assert.deepEqual(await waitUntil(transfers, (sizes) => !sizes.length), []);
  assert.equal((await uploads.request(uploads.path(survivorDraft))).status, 200);
  assert.equal(readFileSync(path, 'utf8'), 'workspace-free attachment');
  const independent = await sessions.create({ workspaceId: null });
  const copy = await uploads.attach({ workspaceId: null, sessionId: independent.id }, [
    { name: 'independent.webm', mimeType: 'video/webm', bytes },
  ]);
  const accepted = await submit(uploads.credential, copy, independent.id);
  assert.equal(accepted.status, 202);
  assert.equal((await finish(independent.id)).body.run.state, 'completed');
  assert.equal(path, sourcePath);
  await request.expect(200, '/sessions/delete', 'POST', { ids: [session.id] });
  assert.equal((await download(session.id)).status, 404);
  assert.deepEqual(await bytesOf(fork.id), bytes);
  await sessions.delete([fork.id]);
  assert.deepEqual(await bytesOf(independent.id), bytes);
  await sessions.delete([independent.id]);
  assert.equal((await download(independent.id)).status, 404);
  assert.equal((await uploads.request(uploads.path(survivorDraft), { method: 'DELETE' })).status, 200);
  assert.ok(existsSync(sourcePath), 'a shared object is not swept on draft or session deletion');
  assert.deepEqual(await waitUntil(transfers, (sizes) => !sizes.length), []);
});
