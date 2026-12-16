import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fork } from 'node:child_process';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { getPaths, ensurePaths } from '@mini-harness/platform/paths';
import { bootProfile, ensureProfile } from '@mini-harness/profile';
import {
  appendFileSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  statSync,
  copyFileSync,
  existsSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture } from '../support/api-fixture.ts';

test('the web Profile runs end to end with a replacement session backend', async (t) => {
  const { app, paths, request, finish, mock } = await fixture(t, undefined, (paths) => {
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

test(
  'two processes share catalog updates, not writers, through a Home alias',
  { timeout: 30000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'mini-shared-'));
    const paths = getPaths(root, { MINI_HARNESS_HOME: join(root, 'home') });
    ensurePaths(paths);
    ensureProfile('headless', paths);
    const alias = join(root, 'alias');
    symlinkSync(paths.home, alias, 'junction');
    const launch = { interactive: false, shutdown() {} } as const;
    const app = await bootProfile('headless', paths, launch);
    const peer = fork(new URL('../support/shared-home.js', import.meta.url), {
      env: { ...process.env, MINI_HARNESS_HOME: alias },
    });
    const exited = once(peer, 'exit');
    t.after(async () => {
      if (!peer.killed) peer.kill('SIGKILL');
      await exited;
      await app.close();
      rmSync(root, { recursive: true, force: true });
    });
    const { harnessSessions: sessions, harnessCredentials: credentials, harnessProfile: profile } = app.ctx;
    const { version } = profile.configuration('locale', 'home');
    assert.equal((await once(peer, 'message'))[0], 0);
    assert.equal(sessions.list().length, 0);
    const other = once(peer, 'message');
    const pending = credentials.modify('probe/same', async () => {
      peer.send('go');
      await other;
      return { kind: 'grant', payload: 'rotated' };
    });
    const local = await sessions.create({ title: 'Local' });
    sessions.log(local.id).append({ type: 'plugin-record', namespace: 'probe', data: 'local' });
    await credentials.modify('probe/local', () => ({ kind: 'grant', payload: 'local' }));
    const [{ owner, child, rotated, refused }] = await other;
    await pending;
    assert.equal(rotated, false, 'a competing refresh must not enter the callback');
    assert.equal(refused, true);
    assert.deepEqual([...credentials.records('probe').keys()].sort(), ['local', 'remote', 'same']);
    assert.deepEqual(credentials.read('probe/same'), { kind: 'grant', payload: 'rotated' });
    await assert.rejects(
      profile.editConfig('locale', () => ({ preference: 'en' }), undefined, { target: 'home', version }),
      { code: 'conflict' },
    );
    const observed = once(peer, 'message');
    peer.send('check');
    assert.equal((await observed)[0], 3);
    assert.equal(sessions.list().length, 3);
    const storage = app.ctx.harnessSessionPersistence;
    const read = t.mock.method(storage, 'readHistory');
    assert.equal(
      sessions.inspectLog(child, (log) => log.entries().length),
      2,
    );
    assert.equal(read.mock.callCount(), 1);
    read.mock.restore();
    assert.throws(() => sessions.log(child), { code: 'conflict' });
    assert.equal(sessions.logError(child), undefined);
    await assert.rejects(sessions.delete([owner]), { code: 'conflict' });
    assert.deepEqual(sessions.descendants([owner]), [owner, child]);
    if (process.platform !== 'win32')
      assert.equal(statSync(join(paths.home, '.session-locks', child)).mode & 0o777, 0o600);
    // The peer deletes and recreates the same initialization key while our delete drains.
    const seeded = once(peer, 'message');
    peer.send('seed');
    const [id] = await seeded;
    const original = sessions.assertAvailable(id);
    const value = () => sessions.pluginRecords<string>(id, 'generation')[0]?.data;
    assert.equal(value(), 'old');
    const release = sessions.registerResources({
      async drain() {
        const replaced = once(peer, 'message');
        peer.send('replace');
        assert.equal((await replaced)[0], id);
      },
    });
    await assert.rejects(sessions.delete([id]), { code: 'conflict' });
    release();
    assert.equal(value(), 'new');
    assert.throws(() => storage.openWriter(original, () => {}), { code: 'conflict' });
    const cleanupEntered = Promise.withResolvers<void>();
    const permitCleanup = Promise.withResolvers<void>();
    const forget = app.ctx.on('profile/scopes-forgotten', async () => {
      cleanupEntered.resolve();
      await permitCleanup.promise;
    });
    const removing = sessions.delete([id]);
    try {
      await Promise.race([
        cleanupEntered.promise,
        removing.then(() => {
          throw new Error('Cleanup did not wait for the participant');
        }),
      ]);
      assert.equal(storage.reserve([id]), undefined);
      assert.ok(storage.loadCatalog().pendingCleanup?.some((item) => item.id === id));
      // The reservation survives the async cleanup, but the catalog remains writable.
      const renamed = once(peer, 'message');
      peer.send('rename');
      assert.equal((await renamed)[0], 'Remote during cleanup');
      assert.equal(sessions.get(owner)?.title, 'Remote during cleanup');
    } finally {
      permitCleanup.resolve();
      forget();
      await removing;
    }
    assert.equal(storage.loadCatalog().pendingCleanup, undefined);

    peer.kill('SIGKILL');
    await exited;
    // Settle between the startup index scan and the writer acquisition.
    const [candidate] = sessions.pluginRecords<{ state: string }>(child, 'runs/history');
    assert.ok(candidate);
    const open = storage.openWriter.bind(storage);
    const intercept = t.mock.method(
      storage,
      'openWriter',
      (...args: Parameters<typeof open>) => {
        if (args[0].id === child) {
          const writer = open(args[0], () => {});
          writer.append({
            ...candidate,
            seq: candidate.seq + 1,
            id: 'aaaaaaaa',
            data: { ...candidate.data, state: 'completed' },
          });
          writer.close();
        }
        return open(...args);
      },
      { times: 1 },
    );
    await app.ctx.parallel('harness/start');
    assert.equal(intercept.mock.callCount(), 1);
    assert.equal(
      sessions.pluginRecords<{ state: string }>(child, 'runs/history')[0]?.data.state,
      'completed',
    );
    sessions.log(child).append({ type: 'plugin-record', namespace: 'probe', data: 'after crash' });
    await app.close();
    const restored = await bootProfile('headless', paths, launch);
    try {
      const records = restored.ctx.harnessSessions;
      assert.equal(records.list().length, 3);
      assert.equal(records.historyPosition(child)?.sequence, 4);
      assert.equal(records.historyPosition(local.id)?.sequence, 1);
      assert.deepEqual(await records.delete([owner]), [owner, child]);
      assert.deepEqual(records.list(), [local]);
      const off = restored.ctx.on('profile/scopes-forgotten', async () => {
        throw new Error('Could not purge private plugin data');
      });
      await assert.rejects(records.delete([local.id]), /profile\/scopes-forgotten/);
      off();
      const remaining = restored.ctx.harnessSessionPersistence;
      assert.deepEqual(
        remaining.loadCatalog().pendingCleanup?.map(({ id }) => id),
        [local.id],
      );
      await records.create();
      assert.equal(remaining.loadCatalog().pendingCleanup, undefined);
    } finally {
      await restored.close();
    }
  },
);
