import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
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
    writeFileSync(
      join(profile, 'cordis.patch.yml'),
      JSON.stringify({
        plugins: [
          { id: 'session-fs', disabled: true },
          { id: 'memory-sessions', name: './memory-sessions.js' },
        ],
      }),
    );
  });
  const ctx = app.runtime.plugins.ctx;
  const sessions = ctx.harnessSessions;
  const id = sessions.create().id;
  const child = sessions.create({ parentId: id });
  const bytes = Buffer.from([0, 1, 2, 3]);
  const attachment = createHash('sha256').update(bytes).digest('hex');
  const delivery = await request('/sessions/' + id + '/runs', 'POST', {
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
  const revision = log.fork({ type: 'branch' }, null, original);
  log.append({ type: 'plugin-record', namespace: 'notes', scope: 'session', key: 'note', data: 'retained' });
  assert.deepEqual(
    log.branch().map((entry) => entry.id),
    [revision.id],
  );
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
  const result = await runTool(tool, 'attachment-copy', { command });
  assert.equal(result.state, 'finished');
  const [directory, contents, originalBytes] = JSON.parse(String(result.details?.stdout));
  assert.deepEqual(contents, [attachment]);
  assert.equal(originalBytes, bytes.toString('base64'));
  assert.equal(existsSync(directory), false);
  assert.deepEqual(sessions.readAttachment(id, attachment), bytes);

  const exported = await request('/sessions/export', 'POST', { ids: [id] });
  assert.equal(exported.body.version, 3);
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
  assert.deepEqual(header, { type: 'session', version: 1, id, createdAt: sessions.get(id)?.createdAt });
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
  assert.equal(existsSync(paths.registry), false);
});
