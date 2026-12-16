import { stageFile } from '../../../../test/support/session-persistence.ts';
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { Context } from '@mini-harness/cordis';
import assert from 'node:assert/strict';
import { sessionPaths, MemorySessionPersistence } from '../../../../test/support/session-persistence.ts';
import { SessionRegistry } from '../src/registry.ts';
import type { SessionChange } from '../src/index.ts';
import type { SessionCatalog, SessionEntry, SessionIdentity, SessionRecord } from '../src/persistence.ts';

const record = (workspaceId: string | null, overrides: Partial<SessionRecord> = {}): SessionRecord => ({
  id: '11111111-1111-4111-8111-111111111111',
  workspaceId,
  ownerId: null,
  origin: null,
  title: 'Conversation',
  titleSource: 'manual',
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

test('catalog startup rejects old formats, invalid identity and ownership, and malformed cleanup', (t) => {
  const paths = sessionPaths(t);
  const persistence = new MemorySessionPersistence();
  const previous = { version: 2, sessions: [record(null)] };
  persistence.commitCatalog(previous as SessionCatalog);
  assert.throws(
    () => new SessionRegistry(new Context(), persistence, paths),
    /Unsupported conversation catalog version/,
  );
  assert.deepEqual(persistence.loadCatalog(), previous);
  persistence.commitCatalog({ version: 3, sessions: [record(null), record(null)] });
  assert.throws(() => new SessionRegistry(new Context(), persistence, paths), /Invalid conversation index/);
  persistence.commitCatalog({
    version: 3,
    sessions: [record(null, { ownerId: '22222222-2222-4222-8222-222222222222' })],
  });
  assert.throws(
    () => new SessionRegistry(new Context(), persistence, paths),
    /Invalid conversation ancestry/,
  );
  persistence.commitCatalog({ version: 3, sessions: [record(null)], pendingCleanup: [record(null)] });
  assert.throws(
    () => new SessionRegistry(new Context(), persistence, paths),
    /Invalid session cleanup journal/,
  );
});

test('journaled subtree deletion resumes after partial cleanup', async (t) => {
  const paths = sessionPaths(t);
  const unrelated = record(null);
  const ownerId = '33333333-3333-4333-8333-333333333333';
  const child = record(null, { id: '22222222-2222-4222-8222-222222222222', ownerId });
  const parent = record(null, { id: ownerId });
  let interrupted = false;
  class InterruptedRemoval extends MemorySessionPersistence {
    override remove(session: SessionIdentity) {
      if (session.id === child.id && !interrupted) {
        interrupted = true;
        throw new Error('Interrupted cleanup');
      }
      super.remove(session);
    }
  }
  const persistence = new InterruptedRemoval();
  persistence.commitCatalog({ version: 3, sessions: [parent, child, unrelated] });
  const bytes = Buffer.from('attachment awaiting cleanup');
  const id = createHash('sha256').update(bytes).digest('hex');
  const ctx = new Context();
  const sessions = new SessionRegistry(ctx, persistence, paths);
  sessions.storeAttachments(child.id, [await stageFile(paths.home, bytes)]);
  await assert.rejects(sessions.delete([parent.id]), /Interrupted cleanup/);
  sessions.dispose();
  assert.deepEqual(persistence.readAttachment(child, id), bytes);

  const forgotten: string[] = [];
  const restored = new SessionRegistry(new Context(), persistence, paths, async (keys) => {
    forgotten.push(...keys);
  });
  t.after(() => restored.dispose());
  await restored.recoverCleanup();
  assert.deepEqual(restored.list(), [unrelated]);
  assert.deepEqual(forgotten, ['session:' + parent.id, 'session:' + child.id]);
  assert.equal(persistence.readAttachment(child, id), undefined);
  assert.deepEqual(persistence.loadCatalog(), { version: 3, sessions: [unrelated] });
});

test('an uncertain write suppresses the commit and recovers the persisted leaf on reopen', async (t) => {
  const paths = sessionPaths(t);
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
  const ctx = new Context();
  const sessions = new SessionRegistry(ctx, new UncertainWrite(), paths);
  t.after(() => sessions.dispose());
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

test('a lost catalog acknowledgement blocks mutations until the catalog is reloaded', async (t) => {
  const paths = sessionPaths(t);
  let loseAcknowledgement = false;
  class UncertainCatalog extends MemorySessionPersistence {
    override commitCatalog(catalog: SessionCatalog) {
      super.commitCatalog(catalog);
      if (loseAcknowledgement) {
        loseAcknowledgement = false;
        throw new Error('Failed to sync catalog directory');
      }
    }
  }
  const persistence = new UncertainCatalog();
  const ctx = new Context();
  const sessions = new SessionRegistry(ctx, persistence, paths);
  const { id } = await sessions.create({ title: 'Original title' });
  const changes: SessionChange[] = [];
  ctx.on('session/changed', (change) => {
    changes.push(change);
  });
  sessions.registerResources({
    drain: () => assert.fail('Deletion must not start with a stale catalog'),
  });

  loseAcknowledgement = true;
  assert.throws(() => sessions.rename(id, 'Persisted title'), /Restart the Profile/);
  assert.equal(sessions.get(id)?.title, 'Original title');
  assert.deepEqual(changes, []);
  await assert.rejects(sessions.create(), /Restart the Profile/);
  assert.throws(() => sessions.rename(id, 'Stale overwrite'), /Restart the Profile/);
  await assert.rejects(sessions.delete([id]), /Restart the Profile/);
  sessions.dispose();

  const restored = new SessionRegistry(new Context(), persistence, paths);
  t.after(() => restored.dispose());
  assert.equal(restored.get(id)?.title, 'Persisted title');
  assert.equal(restored.rename(id, 'After reload').title, 'After reload');
});

test('initialization publishes committed records and verifies original upload identities', async (t) => {
  const paths = sessionPaths(t);
  class CorruptUpload extends MemorySessionPersistence {
    corrupt = false;
    override readAttachment(session: SessionIdentity, contentId: string) {
      return this.corrupt ? Buffer.from('incorrect upload') : super.readAttachment(session, contentId);
    }
  }
  const persistence = new CorruptUpload();
  const ctx = new Context();
  const sessions = new SessionRegistry(ctx, persistence, paths);
  t.after(() => sessions.dispose());
  const owner = await sessions.create();
  const bytes = Buffer.from('initial upload');
  const id = createHash('sha256').update(bytes).digest('hex');
  const namespace = 'fixture';
  const changed = await stageFile(paths.home, bytes);
  writeFileSync(changed.path, Buffer.from('incorrect upload'));
  assert.throws(() => sessions.storeAttachments(owner.id, [changed]), /Invalid attachment content identity/);
  assert.equal(persistence.readAttachment(owner, id), undefined);
  sessions.storeAttachments(owner.id, [await stageFile(paths.home, bytes)]);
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
  const create = async (attachmentBytes: Buffer) => {
    const file = await stageFile(paths.home, attachmentBytes);
    return sessions.createInitialized(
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
  };

  await assert.rejects(
    create(Buffer.from('incorrect upload')),
    /Could not persist the conversation snapshot/,
  );
  assert.deepEqual(persistence.loadCatalog(), { version: 3, sessions: [owner] });
  assert.deepEqual(publications, []);

  const child = await create(bytes);
  assert.equal(child.origin, null);
  assert.equal(child.ownerId, owner.id);
  assert.deepEqual(publications, [{ id: child.id, data: 'initial', bytes }]);
  assert.deepEqual(persistence.loadCatalog(), { version: 3, sessions: [owner, child] });
  assert.deepEqual(
    sessions.inspectLog(child.id, (log) => log.branch()),
    [],
  );
  persistence.corrupt = true;
  assert.throws(() => sessions.readAttachment(child.id, id), /does not match its identity/);
  assert.throws(() => sessions.export([child.id]), /does not match its identity/);
});

test('fork titles inherit the current source title and remain independent', async (t) => {
  const paths = sessionPaths(t);
  const ctx = new Context();
  const sessions = new SessionRegistry(ctx, new MemorySessionPersistence(), paths);
  t.after(() => sessions.dispose());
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

test('snapshot initialization failures are cleaned and an uncertain publication is resolved from the catalog', async (t) => {
  const paths = sessionPaths(t);
  let destination: SessionRecord | undefined;
  class InterruptedSnapshot extends MemorySessionPersistence {
    failWrite = false;
    failPublication = false;
    override openWriter(
      session: SessionRecord,
      validate: Parameters<MemorySessionPersistence['openWriter']>[1],
    ) {
      const writer = super.openWriter(session, validate);
      if (!this.failWrite) return writer;
      destination = session;
      return {
        ...writer,
        append() {
          throw new Error('Interrupted snapshot write');
        },
      };
    }
    override commitCatalog(catalog: SessionCatalog) {
      super.commitCatalog(catalog);
      if (this.failPublication && !catalog.pendingCleanup) {
        this.failPublication = false;
        throw new Error('Lost snapshot publication acknowledgement');
      }
    }
  }
  const persistence = new InterruptedSnapshot();
  const forgotten: string[] = [];
  const ctx = new Context();
  const sessions = new SessionRegistry(ctx, persistence, paths, async (keys) => {
    forgotten.push(...keys);
  });
  t.after(() => sessions.dispose());
  const source = await sessions.create();
  const bytes = Buffer.from('original upload');
  const id = createHash('sha256').update(bytes).digest('hex');
  sessions.storeAttachments(source.id, [await stageFile(paths.home, bytes)]);
  const leaf = sessions.log(source.id).append({
    type: 'plugin-record',
    namespace: 'notes',
    data: 'history',
    attachments: [id],
  });
  const origin = { sessionId: source.id, entryId: leaf.id };
  const published: string[] = [];
  ctx.on('session/membership-changed', (id) => {
    published.push(id);
  });
  const createFork = () => sessions.fork(origin);

  persistence.failWrite = true;
  await assert.rejects(createFork(), /Could not persist the conversation snapshot/);
  assert.ok(destination);
  assert.deepEqual(persistence.readHistory(destination), []);
  assert.deepEqual(persistence.loadCatalog(), { version: 3, sessions: [source] });
  assert.deepEqual(published, []);
  assert.deepEqual(forgotten, []);

  persistence.failWrite = false;
  persistence.failPublication = true;
  await assert.rejects(createFork(), /Restart the Profile/);
  assert.deepEqual(sessions.list(), [source]);
  assert.deepEqual(published, []);

  sessions.dispose();
  const restored = new SessionRegistry(new Context(), persistence, paths);
  t.after(() => restored.dispose());
  await restored.recoverCleanup();
  const fork = restored.list().find(({ id }) => id !== source.id)!;
  assert.deepEqual(fork.origin, origin);
  assert.deepEqual(restored.readAttachment(fork.id, id), bytes);
  assert.equal(
    restored.inspectLog(fork.id, (log) => log.leafId),
    leaf.id,
  );
});

test('session removal waits for resource participants even while their Fibers unload', async (t) => {
  const paths = sessionPaths(t);
  const ctx = new Context();
  const sessions = new SessionRegistry(ctx, new MemorySessionPersistence(), paths);
  const { id } = await sessions.create();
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
    await Promise.all([unloading, deletion]);
    sessions.dispose();
  }
  assert.equal(sessions.get(id), undefined);
});
