import { uploadClient } from '../support/uploads.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture } from '../support/api-fixture.ts';

test('the web Profile runs end to end with a replacement session backend', async (t) => {
  const { app, paths, request, finish, mock, base, headers } = await fixture(t, undefined, (paths) => {
    const profile = join(paths.home, 'profiles', 'web');
    copyFileSync(
      new URL('../support/session-persistence.js', import.meta.url),
      join(profile, 'memory-sessions.js'),
    );
    const file = join(profile, 'cordis.patch.yml');
    const settings = JSON.parse(readFileSync(file, 'utf8'));
    settings.push(
      { id: 'session-fs', disabled: true },
      { insert: [{ id: 'memory-sessions', name: './memory-sessions.js' }] },
    );
    writeFileSync(file, JSON.stringify(settings));
  });
  const ctx = app.runtime.ctx;
  const sessions = ctx.harnessSessions;
  const id = (await sessions.create()).id;
  const child = await sessions.create({ ownerId: id });
  const bytes = Buffer.from([0, 1, 2, 3]);
  const attachment = createHash('sha256').update(bytes).digest('hex');
  const uploads = uploadClient({ base, headers });
  const { draftId, references } = await uploads.attach(
    { sessionId: id, workspaceId: sessions.get(id)!.workspaceId },
    [{ name: 'bytes.bin', mimeType: 'application/octet-stream', bytes }],
  );
  const delivery = await request(
    '/sessions/' + id + '/runs',
    'POST',
    {
      target: { leafId: null },
      message: 'Read the original upload',
      draftId,
      references,
    },
    uploads.credential,
  );
  assert.equal(delivery.status, 202);
  assert.equal((await finish(id)).body.run.state, 'completed');
  const log = sessions.log(id);
  const original = log.leafId;
  assert.ok(original);
  log.select(null, original);
  log.append({ type: 'plugin-record', namespace: 'notes', category: 'state', key: 'note', data: 'retained' });
  assert.deepEqual(log.branch(), []);
  assert.deepEqual(
    sessions.pluginRecords(id, 'notes', { key: 'note' }).map((entry) => entry.data),
    ['retained'],
  );

  const directory = join(paths.home, 'attachments');
  assert.equal(existsSync(directory), false);
  assert.equal(sessions.localAttachmentDirectory(id), undefined);
  assert.doesNotMatch(JSON.stringify(mock.requests[0]), /Original uploads are stored in/);
  assert.deepEqual(sessions.readAttachment(id, attachment), bytes);

  const exported = await request('/sessions/export', 'POST', { ids: [id] });
  assert.equal(exported.body.version, 4);
  assert.deepEqual(
    exported.body.sessions.map((session: { id: string }) => session.id),
    [id, child.id],
  );
  const [entry] = exported.body.sessions;
  assert.deepEqual(entry.attachments, { [attachment]: bytes.toString('base64') });
  const [header, ...records] = entry.log
    .trimEnd()
    .split('\n')
    .map((line: string) => JSON.parse(line));
  assert.deepEqual(header, { type: 'session', version: 4, id, createdAt: sessions.get(id)?.createdAt });
  const parentEntries = log.entries();
  assert.deepEqual(
    records.map(({ checksum, ...record }: { checksum: string }) => {
      assert.equal(checksum, createHash('sha256').update(JSON.stringify(record)).digest('hex'));
      return record;
    }),
    parentEntries,
  );
  assert.deepEqual((await request('/sessions/delete', 'POST', { ids: [id] })).body, {
    deleted: [id, child.id],
  });
  assert.deepEqual(sessions.list(), []);
  assert.equal(existsSync(join(paths.home, 'sessions.json')), false);
  assert.equal(existsSync(directory), false);
});

test('corrupt history stays isolated and export rejects a replaced healthy log', async (t) => {
  const { app, paths } = await fixture(t);
  const sessions = app.runtime.ctx.harnessSessions;
  const damaged = await sessions.create({ workspaceId: null, title: 'Damaged' });
  const healthy = await sessions.create({ workspaceId: null, title: 'Healthy' });
  sessions.log(damaged.id).append({ type: 'plugin-record', namespace: 'fixture', data: null });
  const intact = sessions.log(healthy.id).append({ type: 'plugin-record', namespace: 'fixture', data: null });
  const file = join(paths.home, 'sessions', 'unbound', damaged.id + '.jsonl');
  await app.runtime.stop();
  appendFileSync(file, '{"checksum":"invalid"}\n');
  await app.runtime.start();

  const restored = app.runtime.ctx.harnessSessions;
  assert.deepEqual(
    restored.list().map(({ id }) => id),
    [damaged.id, healthy.id],
  );
  assert.deepEqual(restored.diagnostics(), [{ id: damaged.id, message: 'Corrupt session log checksum' }]);
  assert.throws(() => restored.inspectLog(damaged.id, (log) => log.entries()), /log is unavailable/);
  assert.deepEqual(restored.entry(healthy.id, intact.id), intact);
  assert.deepEqual(await restored.delete([damaged.id]), [damaged.id]);
  assert.deepEqual(restored.list(), [healthy]);
  assert.deepEqual(restored.diagnostics(), []);
  assert.equal(existsSync(file), false);

  const log = restored.log(healthy.id);
  log.append({ type: 'plugin-record', namespace: 'test', data: 'original' });
  const [original] = restored.export([healthy.id]);
  assert.ok(original);
  const [header, first, line] = original.log.split('\n');
  assert.ok(first);
  assert.ok(header && line);
  const entry = JSON.parse(line);
  delete entry.checksum;
  entry.data = 'modified';
  const checksum = createHash('sha256').update(JSON.stringify(entry)).digest('hex');
  const replacement = header + '\n' + first + '\n' + JSON.stringify({ ...entry, checksum }) + '\n';
  assert.equal(Buffer.byteLength(replacement), Buffer.byteLength(original.log));
  const healthyFile = join(paths.home, 'sessions', 'unbound', healthy.id + '.jsonl');
  renameSync(healthyFile, healthyFile + '.old');
  writeFileSync(healthyFile, replacement);
  assert.throws(() => restored.export([healthy.id]), /log is unavailable/);
  assert.match(restored.logError(healthy.id) ?? '', /replaced/);
});
