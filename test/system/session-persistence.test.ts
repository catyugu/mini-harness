import { tryLease } from '@mini-harness/platform/lease';
import { bootProfile } from '@mini-harness/profile';
import { prepareInput } from '@mini-harness/input/prepare';
import { exportHistory } from '@mini-harness/sessions/jsonl';
import { transferSizes, saveFile, uploadClient } from '../support/uploads.ts';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { text } from 'node:stream/consumers';
import {
  appendFileSync,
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
import { fixture, waitUntil } from '../support/api-fixture.ts';
import { sendRun } from '../support/runs.ts';

test('the web Profile runs end to end with a replacement session backend', async (t) => {
  const { app, paths, request, finish, base, headers, mock } = await fixture(t, undefined, (paths) => {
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
  const bytes = Buffer.alloc(8 * 1024 * 1024 + 1, 91);
  const attachment = createHash('sha256').update(bytes).digest('hex');
  const uploads = uploadClient({ base, headers });
  const { references } = await uploads.attach({ sessionId: id, workspaceId: sessions.get(id)!.workspaceId }, [
    { name: 'bytes.bin', mimeType: 'application/octet-stream', bytes },
  ]);
  const delivery = await request(
    '/sessions/' + id + '/runs',
    'POST',
    {
      target: { leafId: null },
      message: 'Read the original upload',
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

  const path = ctx.harnessAttachments.stat(attachment)?.path;
  assert.ok(path);
  assert.ok(JSON.stringify(mock.requests.at(-1)).includes(attachment));
  const download = (session: string) =>
    uploads.request('/sessions/' + session + '/attachments/' + attachment);
  await app.runtime.configuration.update([{ id: 'attachment-input', disabled: true }]);
  await sendRun(ctx, id, 'A different branch without a file');
  assert.doesNotMatch(JSON.stringify(mock.requests.at(-1)), /Read-only attachments/);
  assert.ok(!JSON.stringify(mock.requests.at(-1)).includes(attachment));
  assert.deepEqual(Buffer.from(await (await download(id)).arrayBuffer()), bytes);

  const exported = await request('/sessions/export', 'POST', { ids: [id] });
  assert.equal(exported.body.version, 5);
  assert.deepEqual(
    exported.body.sessions.map((session: { id: string }) => session.id),
    [id, child.id],
  );
  const [entry] = exported.body.sessions;
  assert.deepEqual(exported.body.attachments, { [attachment]: bytes.toString('base64') });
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
  await app.runtime.configuration.update([{ id: 'attachment-history', disabled: true }]);
  assert.equal((await download(id)).status, 404);
  assert.deepEqual(
    (await request('/sessions/export', 'POST', { ids: [id] })).body.attachments,
    exported.body.attachments,
    'export reads durable originals without attachment history or uploads',
  );
  await app.runtime.configuration.update([{ id: 'attachments', disabled: true }]);
  assert.equal(ctx.get('harnessAttachments'), undefined);
  assert.equal((await request('/sessions/export', 'POST', { ids: [id] })).status, 503);
  await sendRun(ctx, child.id, 'Plain text without attachment plugins');
  const textExport = await request('/sessions/export', 'POST', { ids: [child.id] });
  assert.equal(textExport.status, 200);
  assert.match(textExport.body.sessions[0].log, /Plain text without attachment plugins/);
  assert.deepEqual(textExport.body.attachments, {});
  const branch = await sessions.fork({ sessionId: id, entryId: original });
  const history = await request('/sessions/' + branch.id + '/history');
  assert.match(JSON.stringify(history.body.timeline), /Read the original upload/);
  assert.deepEqual((await request('/sessions/delete', 'POST', { ids: [id] })).body, {
    deleted: [id, child.id],
  });
  assert.deepEqual(sessions.list(), [branch]);
  await app.runtime.configuration.update([
    { id: 'attachments', disabled: false },
    { id: 'attachment-history', disabled: false },
  ]);
  assert.deepEqual(Buffer.from(await (await download(branch.id)).arrayBuffer()), bytes);
  assert.equal(ctx.harnessAttachments.stat(attachment)?.path, path);
  const copy = await sessions.fork({ sessionId: branch.id, entryId: original }, { ownerId: branch.id });
  const store = ctx.harnessAttachments;
  const open = t.mock.method(store, 'open');
  const shared = await request('/sessions/export', 'POST', { ids: [branch.id] });
  assert.equal(shared.status, 200);
  assert.deepEqual(
    shared.body.sessions.map((session: { id: string }) => session.id),
    [branch.id, copy.id],
  );
  assert.deepEqual(shared.body.attachments, { [attachment]: bytes.toString('base64') });
  assert.deepEqual(
    open.mock.calls.map(({ arguments: [key] }) => key),
    [attachment],
  );
  open.mock.restore();

  // Hold the source open until disconnect so cleanup isn't a race against a fast disk.
  const source = new PassThrough();
  const pending = t.mock.method(store, 'open', () => ({ body: source, size: bytes.length }), { times: 1 });
  const controller = new AbortController();
  source.write(bytes.subarray(0, 65536));
  try {
    const interrupted = await fetch(base + '/api/sessions/export', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ids: [branch.id] }),
      signal: controller.signal,
    });
    assert.equal(interrupted.status, 200);
    await waitUntil(
      () => pending.mock.callCount(),
      (count) => count === 1,
    );
  } finally {
    controller.abort();
  }
  await waitUntil(() => source.closed, Boolean);
  await sessions.delete([branch.id]);
  assert.equal((await download(branch.id)).status, 404);
  assert.equal(existsSync(join(paths.home, 'sessions.json')), false);
  assert.equal(existsSync(path), true, 'Deletion revokes the reference, not the shared original');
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
  const serialized = exportHistory(original.record, original.log.entries());
  const [header, first, line] = serialized.split('\n');
  assert.ok(first);
  assert.ok(header && line);
  const entry = JSON.parse(line);
  delete entry.checksum;
  entry.data = 'modified';
  const checksum = createHash('sha256').update(JSON.stringify(entry)).digest('hex');
  const replacement = header + '\n' + first + '\n' + JSON.stringify({ ...entry, checksum }) + '\n';
  assert.equal(Buffer.byteLength(replacement), Buffer.byteLength(serialized));
  const healthyFile = join(paths.home, 'sessions', 'unbound', healthy.id + '.jsonl');
  renameSync(healthyFile, healthyFile + '.old');
  writeFileSync(healthyFile, replacement);
  assert.throws(() => restored.export([healthy.id]), /log is unavailable/);
  assert.match(restored.metadata(healthy.id)?.logError ?? '', /replaced/);
});

test('rejected branch selections leave the writer available to another Host', async (t) => {
  const { app, paths, request } = await fixture(t);
  const { harnessSessions: sessions, harnessSessionPersistence: storage } = app.runtime.ctx;
  const peer = await bootProfile('headless', paths, { interactive: false, shutdown() {} });
  try {
    const other = peer.ctx.harnessSessionPersistence;
    const source = await sessions.create({ workspaceId: null });
    const first = sessions
      .log(source.id)
      .append({ type: 'plugin-record', namespace: 'probe', data: 'first' });
    const fork = () => sessions.fork({ sessionId: source.id, entryId: first.id });
    const select = (id: string, leafId: string | null, expectedLeafId: string | null) =>
      request('/sessions/' + id + '/branches/select', 'POST', { leafId, expectedLeafId });
    const history = (id: string) => sessions.inspectLog(id, (log) => [log.leafId, log.position.sequence]);
    const peerCanWrite = (id: string) => {
      using _writer = other.openWriter(other.stat(id)!, () => {});
    };
    const open = storage.openWriter.bind(storage);
    const duringOpen = (entry: Parameters<ReturnType<typeof open>['append']>[0]) =>
      t.mock.method(
        storage,
        'openWriter',
        (...args: Parameters<typeof open>) => {
          {
            using writer = other.openWriter(args[0], () => {});
            writer.append(entry);
          }
          return open(...args);
        },
        { times: 1 },
      );

    // A peer advances the branch just before the selecting Host acquires its writer.
    const { id } = await fork();
    const second = {
      ...first,
      type: 'plugin-record',
      namespace: 'probe',
      data: 'second',
      id: randomBytes(16).toString('hex'),
      parentId: first.id,
      seq: 2,
    } as const;
    duringOpen(second);
    assert.equal((await select(id, null, first.id)).status, 409);
    assert.deepEqual(history(id), [second.id, 2]);
    peerCanWrite(id);

    assert.equal((await select(id, null, first.id)).status, 409);
    assert.equal((await select(id, randomBytes(16).toString('hex'), second.id)).status, 400);
    assert.equal((await select(id, first.id, first.id)).status, 409);
    assert.equal((await select(id, second.id, second.id)).status, 200);
    assert.deepEqual(history(id), [second.id, 2]);
    peerCanWrite(id);

    // Inbox changes do not move the branch, so a leaf check alone cannot detect this race.
    const pending = await fork();
    duringOpen({
      ...second,
      namespace: 'runs/inbox',
      category: 'execution',
      data: {
        type: 'enqueue',
        item: { ...prepareInput('queued'), id: 'queued', mode: 'queue', origin: { source: 'user' } },
      },
    });
    assert.equal((await select(pending.id, null, first.id)).status, 409);
    assert.equal((await select(pending.id, first.id, first.id)).status, 409);
    assert.deepEqual(history(pending.id), [first.id, 2]);
    peerCanWrite(pending.id);

    assert.equal((await select(id, first.id, second.id)).status, 200);
    assert.equal((await select(id, null, second.id)).status, 409);
    assert.deepEqual(history(id), [first.id, 3]);
    assert.throws(() => peerCanWrite(id), { code: 'conflict' });
  } finally {
    await peer.close();
  }
});

test(
  'two processes share session generations, not writers, through a Home alias',
  { timeout: 30000 },
  async (t) => {
    const {
      app: { runtime },
      root,
      paths,
    } = await fixture(t);
    const alias = join(root, 'alias');
    symlinkSync(paths.home, alias, 'junction');
    const peer = fork(new URL('../support/shared-home.js', import.meta.url), {
      env: { ...process.env, MINI_HARNESS_HOME: alias },
    });
    const exited = once(peer, 'exit');
    t.after(async () => {
      if (!peer.killed) peer.kill('SIGKILL');
      await exited;
    });
    const {
      harnessSessions: sessions,
      harnessCredentials: credentials,
      harnessProfile: profile,
      harnessSessionPersistence: storage,
    } = runtime.ctx;
    const { version } = profile.configuration('locale', 'home');
    assert.equal((await once(peer, 'message'))[0], 0);
    assert.equal(sessions.list().length, 0);
    const ask = async (message: string) => {
      const reply = once(peer, 'message');
      peer.send(message);
      return (await reply)[0];
    };
    const other = once(peer, 'message');
    const pending = credentials.modify('probe/same', async () => {
      peer.send('go');
      await other;
      return { kind: 'grant', payload: 'rotated' };
    });
    const local = await sessions.create({ title: 'Local' });
    sessions.log(local.id).append({ type: 'plugin-record', namespace: 'probe', data: 'local' });
    await credentials.modify('probe/local', () => ({ kind: 'grant', payload: 'local' }));
    const [{ owner, child }] = await other;
    await pending;
    {
      using held = tryLease(join(paths.home, 'sessions.json.lock'));
      assert.ok(held);
      assert.equal(storage.stat(local.id)?.record.title, 'Local');
      assert.equal(storage.list().length, 3);
    }
    assert.deepEqual([...credentials.records('probe').keys()].sort(), ['local', 'remote', 'same']);
    assert.deepEqual(credentials.read('probe/same'), { kind: 'grant', payload: 'rotated' });
    await assert.rejects(
      profile.editConfig('locale', () => ({ preference: 'en' }), undefined, { target: 'home', version }),
      { code: 'conflict' },
    );
    const position = () => sessions.historyPosition(child)?.sequence;
    assert.equal(position(), 1);
    assert.equal(await ask('append'), 3);
    assert.equal(sessions.list().length, 3);
    assert.equal(position(), 2);
    assert.throws(() => sessions.log(child), { code: 'conflict' });
    assert.equal(sessions.metadata(child)?.logError, undefined);
    await assert.rejects(sessions.delete([owner]), { code: 'conflict' });
    assert.deepEqual(sessions.descendants([owner]), [owner, child]);
    if (process.platform !== 'win32')
      assert.equal(statSync(join(paths.home, 'sessions', child + '.lock')).mode & 0o777, 0o600);
    const id = await ask('seed');
    const previous = storage.stat(id)!;
    const value = () => sessions.pluginRecords<string>(id, 'generation')[0]?.data;
    assert.equal(value(), 'old');
    // Mutate the tree from a peer precisely between selection and commit.
    const duringDrain = async (action: string) => {
      let reply: string | undefined;
      const off = sessions.registerResources({
        async drain() {
          reply = await ask(action);
        },
      });
      await assert.rejects(sessions.delete([id]), { code: 'conflict' });
      off();
      assert.ok(reply);
      return reply;
    };
    assert.equal(await duringDrain('replace'), id);
    assert.equal(value(), 'new');
    assert.throws(() => storage.openWriter(previous, () => {}), { code: 'conflict' });
    const added = await duringDrain('child');
    assert.deepEqual(sessions.descendants([id]), [id, added]);
    // Kill the deleting peer after atomic unpublish, before scope and file cleanup.
    const file = join(paths.home, 'sessions', 'unbound', added + '.jsonl');
    const digest = createHash('sha256').update('durable').digest('hex');
    const original = runtime.ctx.harnessAttachments.stat(digest)?.path;
    assert.ok(original && original.includes(digest));
    await saveFile(runtime.ctx, Buffer.from('durable'));
    assert.equal(runtime.ctx.harnessAttachments.stat(digest)?.path, original);
    assert.equal(statSync(original).nlink, 1);
    const survivor = await sessions.fork({
      sessionId: added,
      entryId: sessions.historyPosition(added)!.leafId,
    });
    assert.equal(await ask('delete'), 'hidden');
    assert.ok(existsSync(file));
    assert.equal(readFileSync(original, 'utf8'), 'durable');
    assert.deepEqual(
      new Set(sessions.list().map(({ id }) => id)),
      new Set([local.id, owner, child, survivor.id]),
    );
    assert.equal(storage.stat(id), undefined);
    assert.equal(storage.stat(added), undefined);
    const input = { record: previous.record, owner: undefined, entries: [] };
    await assert.rejects(storage.create(input), { code: 'conflict' });
    await storage.recover(async () => assert.fail('Peer still owns cleanup'));
    sessions.rename(owner, 'Still writable');
    peer.kill('SIGKILL');
    await exited;
    // Settle between the startup index scan and the writer acquisition.
    const [candidate] = sessions.pluginRecords<{ state: string }>(child, 'runs/history');
    assert.ok(candidate);
    const open = storage.openWriter.bind(storage);
    t.mock.method(
      storage,
      'openWriter',
      (...args: Parameters<typeof open>) => {
        assert.equal(args[0].record.id, child);
        {
          using writer = open(args[0], () => {});
          writer.append({
            ...candidate,
            seq: candidate.seq + 1,
            id: 'aaaaaaaa',
            data: { ...candidate.data, state: 'completed' },
          });
        }
        return open(...args);
      },
      { times: 1 },
    );
    await runtime.ctx.parallel('harness/start');
    assert.equal(
      sessions.pluginRecords<{ state: string }>(child, 'runs/history')[0]?.data.state,
      'completed',
    );
    sessions.log(child).append({ type: 'plugin-record', namespace: 'probe', data: 'after crash' });
    await runtime.stop();
    await runtime.start();
    const records = runtime.ctx.harnessSessions;
    assert.equal(existsSync(file), false, 'startup must reclaim the crashed deletion');
    assert.deepEqual(transferSizes(paths.home), []);
    assert.equal(await text(runtime.ctx.harnessAttachments.open(digest)!.body), 'durable');
    assert.match(JSON.stringify(records.export([survivor.id])[0]?.log.entries()), new RegExp(digest));
    await records.delete([survivor.id]);
    assert.equal(existsSync(original), true);
    assert.equal(records.list().length, 3);
    assert.equal(records.get(owner)?.title, 'Still writable');
    assert.equal(records.historyPosition(child)?.sequence, 4);
    assert.equal(records.historyPosition(local.id)?.sequence, 1);
    assert.deepEqual(await records.delete([owner]), [owner, child]);
    assert.deepEqual(records.list(), [local]);
    // A separate catalog publisher may hold the lease during a durable flush.
    const restored = runtime.ctx.harnessSessionPersistence;
    let publication: ReturnType<typeof restored.create>;
    {
      using held = tryLease(join(paths.home, 'sessions.json.lock'));
      assert.ok(held);
      publication = restored.create(input);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(restored.stat(id), undefined);
    }
    assert.ok(await publication);
  },
);
