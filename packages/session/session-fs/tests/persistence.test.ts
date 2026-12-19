import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  truncateSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { getPaths } from '@mini-harness/environment';
import type { SessionEntry } from '@mini-harness/session-log';
import type { SessionRecord } from '@mini-harness/session-data';
import type { SessionPersistence, SessionSnapshot } from '@mini-harness/session-store';
import { SessionFS } from '../src/persistence.ts';

const noScopes = async () => {};
function read(storage: SessionPersistence, snapshot: SessionSnapshot) {
  using reader = storage.open(snapshot);
  return reader.read();
}
function entry(storage: SessionPersistence, snapshot: SessionSnapshot) {
  using reader = storage.open(snapshot);
  return reader.entry(1);
}
async function fixture(t: test.TestContext, entries: SessionEntry[] = []) {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-session-fs-'));
  const paths = getPaths(root, { MINI_HARNESS_HOME: join(root, 'home') });
  mkdirSync(paths.home);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const session: SessionRecord = {
    id: randomUUID(),
    workspaceId: null,
    ownerId: null,
    origin: null,
    title: 'Example',
    titleSource: 'manual',
    createdAt: '2026-12-06T00:00:00.000Z',
  };
  const file = join(paths.home, 'sessions', 'unbound', session.id + '.jsonl');
  const persistence = new SessionFS(paths);
  const snapshot = (await persistence.create({ record: session, owner: undefined, entries }))!;
  const open = () => persistence.openWriter(snapshot, () => {});
  return { paths, file, session, snapshot, persistence, open };
}

const first: SessionEntry<string> = {
  type: 'plugin-record',
  namespace: 'notes',
  data: 'acknowledged',
  seq: 1,
  id: '11111111',
  parentId: null,
  timestamp: '2026-12-06T00:01:00.000Z',
};

test('recovery repairs only an unacknowledged tail and rejects damage to the committed prefix', async (t) => {
  const { paths, file, snapshot, persistence, open } = await fixture(t, [first]);
  assert.equal(
    await persistence.create({ record: snapshot.record, owner: undefined, entries: [] }),
    undefined,
  );
  assert.deepEqual(read(persistence, snapshot), [first]);
  const original = readFileSync(file);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  appendFileSync(file, '{"seq":2,"type":"plug');
  const torn = readFileSync(file);
  const restored = new SessionFS(paths);
  assert.deepEqual(read(restored, snapshot), [first]);
  assert.deepEqual(readFileSync(file), torn);
  assert.throws(
    () =>
      restored.openWriter(snapshot, () => {
        throw new Error('Invalid session ancestry');
      }),
    /Invalid session ancestry/,
  );
  assert.deepEqual(readFileSync(file), torn);
  restored.openWriter(snapshot, (entries) => assert.deepEqual(entries, [first]))[Symbol.dispose]();
  assert.deepEqual(readFileSync(file), original);
  assert.deepEqual(entry(restored, snapshot), first);
  const second = { ...first, seq: 2, id: '22222222', parentId: first.id };
  const checksum = createHash('sha256').update(JSON.stringify(second)).digest('hex');
  appendFileSync(file, JSON.stringify({ ...second, checksum }) + '\n' + '{"seq":3');
  persistence.openWriter(snapshot, (entries) => assert.deepEqual(entries, [first, second]))[Symbol.dispose]();
  assert.deepEqual(read(persistence, snapshot), [first, second]);
  const committed = readFileSync(file);
  const headerLength = committed.indexOf(10) + 1;
  for (const length of [committed.length - 1, headerLength, 0]) {
    truncateSync(file, length);
    assert.throws(() => read(persistence, snapshot), /Acknowledged session history is truncated/);
    assert.throws(() => open(), /Acknowledged session history is truncated/);
    assert.deepEqual(readFileSync(file), committed.subarray(0, length));
  }
});

test('unsupported versions, corrupt records and checksum changes fail closed', async (t) => {
  const { paths, file, session, snapshot } = await fixture(t, [first]);
  const original = readFileSync(file, 'utf8');
  const restored = new SessionFS(paths);
  for (const text of [original + '{"invalid":true}\n', original.replace('acknowledged', 'tampered')]) {
    writeFileSync(file, text);
    assert.throws(() => read(restored, snapshot), /Corrupt session log checksum/);
    assert.equal(readFileSync(file, 'utf8'), text);
  }
  const old =
    JSON.stringify({ type: 'session', version: 3, id: session.id, createdAt: session.createdAt }) +
    '\n{"unfinished"';
  writeFileSync(file, old);
  assert.throws(() => read(new SessionFS(paths), snapshot), /Unsupported session log version/);
  assert.equal(readFileSync(file, 'utf8'), old);
});

test('external writes and same-size file replacements are rejected for indexed history', async (t) => {
  const { file, snapshot, persistence, open } = await fixture(t);
  const writer = open();
  try {
    using before = persistence.open(snapshot);
    writer.append(first);
    assert.deepEqual(before.read(), []);
    assert.throws(() => before.entry(1));
    using after = persistence.open(snapshot);
    assert.notEqual(before.revision, after.revision);
    assert.deepEqual(after.entry(1), first);
    const original = readFileSync(file);
    appendFileSync(file, 'external write\n');
    const bytes = readFileSync(file);
    assert.throws(() => writer.append(first), /size changed/);
    assert.deepEqual(readFileSync(file), bytes);
    renameSync(file, file + '.old');
    writeFileSync(file, original);
    assert.throws(() => read(persistence, snapshot), /replaced/);
    assert.throws(() => entry(persistence, snapshot), /replaced/);
    assert.throws(() => open(), /open for writing/);
    assert.throws(() => writer.append(first), /replaced/);
    assert.deepEqual(readFileSync(file), original);
  } finally {
    writer[Symbol.dispose]();
  }
});

test('history remains absent until written; deletion rejects links outside managed storage', async (t) => {
  const { file, snapshot, persistence, open } = await fixture(t);
  assert.deepEqual(read(persistence, snapshot), []);
  assert.equal(existsSync(file), false);
  const held = open();
  await assert.rejects(persistence.remove([snapshot], noScopes), { code: 'conflict' });
  held[Symbol.dispose]();
  assert.throws(() => held.append(first), /closed/);
  renameSync(file, file + '.old');
  for (const link of [symlinkSync, linkSync]) {
    link(file + '.old', file);
    assert.throws(() => open(), /outside managed storage/);
    await assert.rejects(persistence.remove([snapshot], noScopes), /outside managed storage/);
    assert.deepEqual(persistence.stat(snapshot.record.id), snapshot);
    rmSync(file);
  }
  assert.ok(existsSync(file + '.old'));
  renameSync(file + '.old', file);
  await persistence.remove([snapshot], noScopes);
  assert.equal(existsSync(file), false);
  // Reuse even the timestamp. Identity must not confer authority over the new generation.
  const input = { record: snapshot.record, owner: undefined, entries: [] };
  const current = (await persistence.create(input))!;
  assert.notEqual(current.generation, snapshot.generation);
  assert.throws(() => open(), { code: 'conflict' });
  assert.throws(() => persistence.open(snapshot), { code: 'conflict' });
  assert.throws(() => persistence.rename(snapshot, snapshot.record), { code: 'conflict' });
  const child = { ...snapshot.record, id: randomUUID(), ownerId: snapshot.record.id };
  await assert.rejects(persistence.create({ ...input, record: child, owner: snapshot }), {
    code: 'conflict',
  });
  await assert.rejects(persistence.remove([snapshot], noScopes), { code: 'conflict' });
  assert.deepEqual(persistence.stat(snapshot.record.id), current);
});

test('v3 rows keep their generation and unpublished resources recover without migrating history', async (t) => {
  const { session, paths, file } = await fixture(t, [first]);
  const catalog = join(paths.home, 'sessions.json');
  const original = readFileSync(file);
  const pending = { id: randomUUID(), workspaceId: null };
  const orphan = join(paths.home, 'sessions', 'unbound', pending.id + '.jsonl');
  writeFileSync(orphan, 'uncommitted');
  const storage = new SessionFS(paths);
  writeFileSync(catalog, JSON.stringify({ version: 2, sessions: [session] }));
  assert.throws(() => storage.list(), /Unsupported conversation catalog version/);
  writeFileSync(catalog, JSON.stringify({ version: 3, sessions: [session, session] }));
  assert.throws(() => storage.list(), /Duplicate conversation identity/);
  writeFileSync(catalog, JSON.stringify({ version: 3, sessions: [session], pendingCleanup: [session] }));
  assert.throws(() => storage.list(), /Invalid session cleanup journal/);
  const seed = JSON.stringify({ version: 3, sessions: [session], pendingCleanup: [pending] });
  writeFileSync(catalog, seed);
  const [snapshot] = storage.list().values();
  assert.ok(snapshot);
  assert.deepEqual(snapshot.record, session);
  assert.deepEqual(read(storage, snapshot), [first]);
  assert.equal(readFileSync(catalog, 'utf8'), seed);
  const forget = t.mock.fn(async (ids: readonly string[]) => assert.deepEqual(ids, [pending.id]));
  await storage.recover(forget);
  assert.equal(forget.mock.callCount(), 1);
  assert.equal(existsSync(orphan), false);
  const reopened = new SessionFS(paths);
  assert.equal(
    reopened.rename(snapshot, { title: 'Updated', titleSource: 'manual' }).generation,
    snapshot.generation,
  );
  assert.equal(storage.stat(session.id)?.record.title, 'Updated');
  assert.deepEqual(readFileSync(file), original);
  mkdirSync(join(paths.home, 'sessions', 'records'));
  assert.throws(() => new SessionFS(paths), /Experimental session layout/);
  assert.deepEqual(readFileSync(file), original);
});
