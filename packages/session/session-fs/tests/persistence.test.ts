import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs, {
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
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { getPaths } from '@mini-harness/platform/paths';
import type {
  SessionEntry,
  SessionRecord,
  SessionPersistence,
  SessionSnapshot,
} from '@mini-harness/sessions/persistence';
import { offlineUpgrade } from '../src/metadata.ts';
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
function fixture(t: test.TestContext, entries: SessionEntry[] = []) {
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
  const snapshot = persistence.create({ record: session, owner: undefined, entries, attachments: [] })!;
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

test('recovery repairs only an unacknowledged tail and rejects damage to the committed prefix', (t) => {
  const { paths, file, snapshot, persistence, open } = fixture(t, [first]);
  assert.equal(
    persistence.create({ record: snapshot.record, owner: undefined, entries: [], attachments: [] }),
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

test('unsupported versions, corrupt records and checksum changes fail closed', (t) => {
  const { paths, file, session, snapshot } = fixture(t, [first]);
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

test('external writes and same-size file replacements are rejected for indexed history', (t) => {
  const { file, snapshot, persistence, open } = fixture(t);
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
  const { file, snapshot, persistence, open } = fixture(t);
  assert.deepEqual(read(persistence, snapshot), []);
  assert.equal(existsSync(file), false);
  const held = open();
  await assert.rejects(persistence.remove([snapshot], noScopes), { code: 'conflict' });
  held[Symbol.dispose]();
  assert.throws(() => held.append(first), /closed/);
  assert.throws(() => held.storeAttachments([]), /closed/);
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
  const input = { record: snapshot.record, owner: undefined, entries: [], attachments: [] };
  const current = persistence.create(input)!;
  assert.notEqual(current.generation, snapshot.generation);
  assert.throws(() => open(), { code: 'conflict' });
  assert.throws(() => persistence.open(snapshot), { code: 'conflict' });
  assert.throws(() => persistence.rename(snapshot, snapshot.record), { code: 'conflict' });
  const child = { ...snapshot.record, id: randomUUID(), ownerId: snapshot.record.id };
  assert.throws(() => persistence.create({ ...input, record: child, owner: snapshot }), { code: 'conflict' });
  await assert.rejects(persistence.remove([snapshot], noScopes), { code: 'conflict' });
  assert.deepEqual(persistence.stat(snapshot.record.id), current);
});

test('v3 import validates before publication and resumes an interrupted offline switch without rewriting history', async (t) => {
  const { session, paths, file } = fixture(t, [first]);
  const root = join(paths.home, 'sessions');
  const legacy = join(paths.home, 'sessions.json');
  const original = readFileSync(file);
  const pending = { id: randomUUID(), workspaceId: null };
  rmSync(join(root, 'records'), { recursive: true });
  const run = () => offlineUpgrade(paths.home)!();
  writeFileSync(legacy, JSON.stringify({ version: 2, sessions: [session] }));
  assert.throws(run, /Unsupported conversation catalog version/);
  writeFileSync(legacy, JSON.stringify({ version: 3, sessions: [session], pendingCleanup: [session] }));
  assert.throws(run, /Invalid session cleanup journal/);
  assert.ok(!existsSync(join(root, 'records')));
  const content = JSON.stringify({ version: 3, sessions: [session], pendingCleanup: [pending] });
  writeFileSync(legacy, content);
  const move = fs.renameSync;
  const fault = t.mock.method(fs, 'renameSync', (...args: Parameters<typeof move>) => {
    if (args[0] === legacy) throw new Error('Interrupted archive');
    move(...args);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(run, /Interrupted archive/);
    assert.throws(() => new SessionFS(paths), /all instances stopped/);
    assert.equal(readFileSync(legacy, 'utf8'), content);
  } finally {
    fault.mock.restore();
    syncBuiltinESMExports();
  }
  run();
  assert.equal(offlineUpgrade(paths.home), undefined);
  assert.equal(readFileSync(legacy + '.v3.bak', 'utf8'), content);
  assert.deepEqual(readFileSync(file), original);
  const restored = new SessionFS(paths);
  const [snapshot] = restored.list();
  assert.ok(snapshot);
  assert.deepEqual(snapshot.record, session);
  assert.deepEqual(read(restored, snapshot), [first]);
  const forget = t.mock.fn(async (ids: readonly string[]) => assert.deepEqual(ids, [pending.id]));
  await restored.recover(forget);
  assert.equal(forget.mock.callCount(), 1);
  restored.rename(snapshot, { title: 'Updated', titleSource: 'manual' });
  assert.equal(new SessionFS(paths).stat(session.id)?.record.title, 'Updated');
  assert.equal(existsSync(legacy), false);
  assert.equal(readFileSync(legacy + '.v3.bak', 'utf8'), content);
});
