import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import test from 'node:test';
import { Context } from '@mini-harness/cordis';
import assert from 'node:assert/strict';
import {
  MemorySessionPersistence,
  sessionPaths,
  stageFile,
} from '../../../../test/support/session-persistence.ts';
import { SessionRegistry } from '../src/registry.ts';
import type { SessionChange } from '../src/index.ts';
import {
  SessionCommitError,
  type SessionEntry,
  type SessionSnapshot,
  type SessionSnapshotInput,
} from '../src/persistence.ts';

const paths = { cwd: process.cwd() };
function fixture(
  t: test.TestContext,
  persistence = new MemorySessionPersistence(),
  forget?: ConstructorParameters<typeof SessionRegistry>[3],
) {
  const ctx = new Context();
  const sessions = new SessionRegistry(ctx, persistence, paths, forget);
  t.after(() => sessions.dispose());
  return { ctx, sessions, persistence };
}

test('startup rejects duplicate identities and orphaned sessions from a replacement provider', async (t) => {
  const { sessions, persistence } = fixture(t);
  const record = await sessions.create();
  const session = persistence.stat(record.id)!;
  const load = () => fixture(t, persistence);
  const list = t.mock.method(persistence, 'list', () => [session, session]);
  assert.throws(load, /Duplicate conversation identity/);
  list.mock.mockImplementation(() => [
    { ...session, record: { ...record, ownerId: '22222222-2222-4222-8222-222222222222' } },
  ]);
  assert.throws(load, /Invalid conversation ancestry/);
});

test('an uncertain write suppresses the commit and recovers the persisted leaf on reopen', async (t) => {
  class UncertainWrite extends MemorySessionPersistence {
    override openWriter(...args: Parameters<MemorySessionPersistence['openWriter']>) {
      const writer = super.openWriter(...args);
      return {
        ...writer,
        append(entry: SessionEntry) {
          writer.append(entry);
          throw new Error('Lost write acknowledgement');
        },
      };
    }
  }
  const { ctx, sessions } = fixture(t, new UncertainWrite());
  const session = await sessions.create();
  assert.equal(sessions.modifiedAt(session), session.createdAt);
  const log = sessions.log(session.id);
  const commits: SessionEntry[] = [];
  ctx.on('session/changed', ({ commit }) => {
    if (commit) commits.push(commit.entry);
  });
  assert.throws(
    () => log.append({ type: 'plugin-record', namespace: 'fixture', data: null }),
    /session diagnostics/,
  );
  assert.equal(log.leafId, null);
  assert.deepEqual(commits, []);
  assert.throws(() => log.append({ type: 'plugin-record', namespace: 'fixture', data: null }), /closed/);
  assert.throws(() => sessions.inspectLog(session.id, () => {}), /unavailable/);
  const [recovered] = sessions.log(session.id).branch();
  assert.ok(recovered);
  assert.equal(recovered.seq, 1);
  assert.equal(sessions.modifiedAt(session), recovered.timestamp);
  assert.deepEqual(commits, []);
});

test('a lost metadata acknowledgement blocks mutations until the provider is reopened', async (t) => {
  const { ctx, persistence, sessions } = fixture(t);
  const { id } = await sessions.create({ title: 'Original title' });
  const rename = persistence.rename.bind(persistence);
  t.mock.method(
    persistence,
    'rename',
    (...args: Parameters<typeof rename>) => {
      rename(...args);
      throw new SessionCommitError('Lost rename acknowledgement');
    },
    { times: 1 },
  );
  const changes: SessionChange[] = [];
  ctx.on('session/changed', (change) => {
    changes.push(change);
  });
  sessions.registerResources({
    drain: () => assert.fail('Deletion must not start with a stale snapshot'),
  });

  assert.throws(() => sessions.rename(id, 'Persisted title'), /Restart the Profile/);
  assert.equal(sessions.get(id)?.title, 'Original title');
  assert.deepEqual(changes, []);
  await assert.rejects(sessions.create(), /Restart the Profile/);
  assert.throws(() => sessions.rename(id, 'Stale overwrite'), /Restart the Profile/);
  await assert.rejects(sessions.delete([id]), /Restart the Profile/);
  sessions.dispose();

  const { sessions: restored } = fixture(t, persistence);
  assert.equal(restored.get(id)?.title, 'Persisted title');
  assert.equal(restored.rename(id, 'After reload').title, 'After reload');
});

test('initialization publishes committed records and verifies original upload identities', async (t) => {
  const fixturePaths = sessionPaths(t);
  const { ctx, sessions, persistence } = fixture(t, undefined, async () =>
    assert.fail('No scope was removed'),
  );
  const owner = await sessions.create();
  const bytes = Buffer.from('initial upload');
  const id = createHash('sha256').update(bytes).digest('hex');
  const namespace = 'fixture';
  const wrong = Buffer.from('incorrect upload');
  const corrupted = await stageFile(fixturePaths.home, bytes);
  writeFileSync(corrupted.path, wrong);
  assert.throws(
    () => sessions.storeAttachments(owner.id, [corrupted]),
    /Invalid attachment content identity/,
  );
  assert.equal(sessions.readAttachment(owner.id, id), undefined);
  sessions.storeAttachments(owner.id, [await stageFile(fixturePaths.home, bytes)]);
  assert.equal(sessions.readAttachment(owner.id, id), undefined);
  const ownerLog = sessions.log(owner.id);
  for (const invalid of [id.slice(0, 32), id.toUpperCase()])
    assert.throws(
      () => ownerLog.append({ type: 'plugin-record', namespace, data: 'upload', attachments: [invalid] }),
      /Invalid record attachment references/,
    );
  const publications: { id: string; data: unknown; bytes: Buffer | undefined }[] = [];
  ctx.on('session/membership-changed', (sessionId) => {
    publications.push({
      id: sessionId,
      data: sessions.pluginRecords(sessionId, namespace, { key: 'initial' })[0]?.data,
      bytes: sessions.readAttachment(sessionId, id),
    });
  });
  const create = async (file: Awaited<ReturnType<typeof stageFile>>) =>
    sessions.createInitialized(
      { ownerId: owner.id, title: 'Child' },
      {
        prepare: () => ({
          records: [
            {
              type: 'plugin-record',
              category: 'execution',
              key: 'initial',
              namespace,
              data: 'initial',
              attachments: [id],
            },
          ],
          attachments: [file],
        }),
      },
    );
  await assert.rejects(create(corrupted), /Invalid attachment content identity/);
  assert.deepEqual(sessions.list(), [owner]);
  assert.deepEqual(publications, []);

  const child = await create(await stageFile(fixturePaths.home, bytes));
  assert.equal(child.origin, null);
  assert.equal(child.ownerId, owner.id);
  assert.deepEqual(publications, [{ id: child.id, data: 'initial', bytes }]);
  assert.deepEqual(sessions.list(), [owner, child]);
  assert.deepEqual(
    sessions.inspectLog(child.id, (log) => log.branch()),
    [],
  );
  const open = persistence.open.bind(persistence);
  const corrupt = t.mock.method(persistence, 'open', (session: SessionSnapshot) => ({
    ...open(session),
    readAttachment: () => wrong,
  }));
  assert.throws(() => sessions.readAttachment(child.id, id), /does not match its identity/);
  assert.throws(() => sessions.export([child.id]), /does not match its identity/);
  corrupt.mock.restore();

  // A lost publication acknowledgement must not emit a second membership event or lose the fork.
  const leaf = ownerLog.append({ type: 'plugin-record', namespace, data: 'history', attachments: [id] });
  const origin = { sessionId: owner.id, entryId: leaf.id };
  const publish = persistence.create.bind(persistence);
  t.mock.method(
    persistence,
    'create',
    (input: SessionSnapshotInput) => {
      assert.ok(publish(input));
      throw new SessionCommitError('Publication uncertain');
    },
    { times: 1 },
  );
  await assert.rejects(sessions.fork(origin), /Restart the Profile/);
  assert.deepEqual(sessions.list(), [owner, child]);
  assert.equal(publications.length, 1);
  sessions.dispose();
  const { sessions: restored } = fixture(t, persistence);
  await restored.recoverCleanup();
  const fork = restored.list().find((record) => record.origin)!;
  assert.deepEqual(fork.origin, origin);
  assert.deepEqual(restored.readAttachment(fork.id, id), bytes);
  assert.equal(
    restored.inspectLog(fork.id, (log) => log.leafId),
    leaf.id,
  );
});

test('fork titles inherit the current source title and remain independent', async (t) => {
  const { sessions } = fixture(t);
  const source = await sessions.create();
  sessions.rename(source.id, 'Original title', 'auto');

  const branch = await sessions.fork({ sessionId: source.id, entryId: null });
  assert.equal(branch.title, 'Branch · Original title');
  const nested = await sessions.fork({ sessionId: branch.id, entryId: null });
  assert.equal(nested.title, 'Branch · Branch · Original title');

  sessions.rename(source.id, 'Renamed source');
  assert.equal(sessions.rename(branch.id, 'Automatic title', 'auto').title, 'Branch · Original title');
  assert.equal(sessions.rename(branch.id, 'Custom title').title, 'Custom title');
  assert.equal(sessions.get(nested.id)?.title, 'Branch · Branch · Original title');

  const explicit = await sessions.fork({ sessionId: source.id, entryId: null }, { title: 'Explicit title' });
  assert.equal(explicit.title, 'Explicit title');
  const long = await sessions.create({ title: 'x'.repeat(140) });
  const truncated = await sessions.fork({ sessionId: long.id, entryId: null });
  assert.equal(truncated.title, 'Branch · ' + 'x'.repeat(131));
});

test('removal drains unloading Fibers before unpublishing and resumes interrupted scope cleanup', async (t) => {
  const { ctx, sessions, persistence } = fixture(t, undefined, async () => {
    throw new Error('Interrupted cleanup');
  });
  const unrelated = await sessions.create();
  const { id } = await sessions.create();
  const child = await sessions.create({ ownerId: id });
  const hold = Promise.withResolvers<void>();
  const disposed = Promise.withResolvers<void>();
  const participant = ctx.plugin((plugin) => {
    plugin.effect(() => {
      const unregister = sessions.registerResources({
        drain: () => disposed.promise,
      });
      return async () => {
        await hold.promise;
        disposed.resolve();
        unregister();
      };
    });
  });
  await participant;
  const unloading = participant.dispose();
  const deletion = sessions.delete([id]);
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.ok(sessions.get(id));
    assert.throws(() => sessions.assertAvailable(id), /being deleted/);
  } finally {
    hold.resolve();
    await Promise.all([unloading, assert.rejects(deletion, /Interrupted cleanup/)]);
    sessions.dispose();
  }
  assert.equal(sessions.get(id), undefined);
  const forgotten: string[] = [];
  const { sessions: restored } = fixture(t, persistence, async (keys) => {
    forgotten.push(...keys);
  });
  assert.deepEqual(restored.list(), [unrelated]);
  await restored.recoverCleanup();
  await restored.recoverCleanup();
  assert.deepEqual(forgotten, ['session:' + id, 'session:' + child.id]);
});
