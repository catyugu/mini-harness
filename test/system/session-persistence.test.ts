import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { runTool } from '@mini-harness/tools/execution';
import { fixture } from '../support/api-fixture.ts';

test('the web Profile runs end to end with a replacement session backend', async (t) => {
  const { app, paths, request, finish } = await fixture(t, undefined, (paths) => {
    const profile = join(paths.home, 'profiles', 'web');
    copyFileSync(
      new URL('../support/session-persistence.js', import.meta.url),
      join(profile, 'memory-sessions.js'),
    );
    const file = join(profile, 'cordis.yml');
    const settings = JSON.parse(readFileSync(file, 'utf8'));
    settings.plugins.push(
      { id: 'session-fs', disabled: true },
      { id: 'memory-sessions', module: './memory-sessions.js' },
    );
    writeFileSync(file, JSON.stringify(settings));
  });
  const ctx = app.runtime.ctx;
  const sessions = ctx.harnessSessions;
  const id = (await sessions.create()).id;
  const child = await sessions.create({ placement: { ownerId: id } });
  const bytes = Buffer.from([0, 1, 2, 3]);
  const attachment = createHash('sha256').update(bytes).digest('hex');
  const delivery = await request('/sessions/' + id + '/runs', 'POST', {
    target: { leafId: null },
    message: 'Read the original upload',
    attachments: [
      { name: 'bytes.bin', mimeType: 'application/octet-stream', data: bytes.toString('base64') },
    ],
  });
  assert.equal(delivery.status, 202);
  assert.equal((await finish(id)).body.run.state, 'completed');
  const log = sessions.log(id);
  const original = log.leafId;
  assert.ok(original);
  log.select(null, original);
  log.append({ type: 'plugin-record', namespace: 'notes', category: 'state', key: 'note', data: 'retained' });
  assert.deepEqual(log.branch(log.leafId), []);
  assert.deepEqual(
    sessions.pluginRecords(id, 'notes', { key: 'note' }).map((entry) => entry.data),
    ['retained'],
  );

  const uncommitted = Buffer.from('uncommitted');
  const uncommittedId = createHash('sha256').update(uncommitted).digest('hex');
  sessions.storeAttachments(id, [{ id: uncommittedId, bytes: uncommitted }]);
  const tool = ctx.harnessTools
    .list({ resourceId: id, scope: sessions.runScope(id) })
    .find(({ name }) => name === 'shell');
  assert.ok(tool);
  const command =
    "node -e \"const f=require('node:fs'),p=require('node:path'),d=process.env.MINI_HARNESS_ATTACHMENTS;const names=f.readdirSync(d),file=p.join(d,names[0]);console.log(JSON.stringify([d,names,f.readFileSync(file).toString('base64')]));f.writeFileSync(file,'local edit')\"";
  const result = await runTool(tool, 'attachment-copy', { command, attachmentIds: [attachment] });
  assert.equal(result.state, 'finished');
  const [directory, contents, originalBytes] = JSON.parse(String(result.details?.stdout));
  assert.deepEqual(contents, [attachment]);
  assert.equal(originalBytes, bytes.toString('base64'));
  assert.equal(existsSync(directory), false);
  assert.deepEqual(sessions.readAttachment(id, attachment), bytes);
  await assert.rejects(
    runTool(tool, 'uncommitted-upload', { command, attachmentIds: [uncommittedId] }),
    /Missing uploaded attachment/,
  );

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
  assert.deepEqual(header, { type: 'session', version: 3, id, createdAt: sessions.get(id)?.createdAt });
  const parentEntries = log.entries();
  assert.deepEqual(
    records.map(({ checksum, ...record }: { checksum: string }) => {
      assert.equal(checksum, createHash('sha256').update(JSON.stringify(record)).digest('hex'));
      return record;
    }),
    parentEntries,
  );
  const missing = createHash('sha256').update('missing upload').digest('hex');
  log.append({
    type: 'plugin-record',
    namespace: 'notes',
    data: 'unavailable upload',
    attachments: [missing],
  });
  const plain = await runTool(tool, 'without-uploads', {
    command: 'node -e "console.log(Boolean(process.env.MINI_HARNESS_ATTACHMENTS))"',
  });
  assert.equal(plain.state, 'finished');
  assert.equal(String(plain.details?.stdout).trim(), 'false');
  const selected = await runTool(tool, 'available-upload', { command, attachmentIds: [attachment] });
  assert.equal(selected.state, 'finished');
  await assert.rejects(
    runTool(tool, 'missing-upload', { command, attachmentIds: [missing] }),
    /Missing uploaded attachment/,
  );

  assert.deepEqual((await request('/sessions/delete', 'POST', { ids: [id] })).body, {
    deleted: [id, child.id],
  });
  assert.deepEqual(sessions.list(), []);
  assert.equal(existsSync(paths.registry), false);
});

test('a corrupt log remains in the catalog, is isolated from healthy history and is deletable', async (t) => {
  const { app, paths } = await fixture(t);
  const sessions = app.runtime.ctx.harnessSessions;
  const damaged = await sessions.create({ placement: { workspaceId: null }, title: 'Damaged' });
  const healthy = await sessions.create({ placement: { workspaceId: null }, title: 'Healthy' });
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
});

test('export rejects a replaced JSONL file while a writer is open', async (t) => {
  const { app, paths } = await fixture(t);
  const sessions = app.runtime.ctx.harnessSessions;
  const { id } = await sessions.create({ placement: { workspaceId: null } });
  const log = sessions.log(id);
  log.append({ type: 'plugin-record', namespace: 'test', data: 'original' });
  const [original] = sessions.export([id]);
  const [header, line] = original.log.split('\n');
  const entry = JSON.parse(line);
  delete entry.checksum;
  entry.data = 'modified';
  const checksum = createHash('sha256').update(JSON.stringify(entry)).digest('hex');
  const replacement = header + '\n' + JSON.stringify({ ...entry, checksum }) + '\n';
  assert.equal(Buffer.byteLength(replacement), Buffer.byteLength(original.log));
  const file = join(paths.home, 'sessions', 'unbound', id + '.jsonl');
  renameSync(file, file + '.old');
  writeFileSync(file, replacement);
  assert.throws(() => sessions.export([id]), /log is unavailable/);
  assert.match(sessions.logError(id) ?? '', /replaced/);
});
