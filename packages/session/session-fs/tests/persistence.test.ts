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
import { getPaths } from '@mini-harness/platform/paths';
import type { SessionEntry, SessionRecord } from '@mini-harness/sessions/persistence';
import { SessionFS } from '../src/persistence.ts';
import { MemorySessionPersistence } from '../../../../test/support/session-persistence.ts';

function fixture(t: test.TestContext) {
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
  persistence.withCatalog((catalog, commit) => commit({ ...catalog, sessions: [session] }));
  const open = () => persistence.openWriter(session, () => {});
  return { paths, file, session, persistence, open };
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
  const { paths, file, session, persistence, open } = fixture(t);
  let escaped!: (next: ReturnType<typeof persistence.loadCatalog>) => void;
  persistence.withCatalog((_, commit) => {
    escaped = commit;
  });
  assert.throws(() => escaped({ version: 3, sessions: [] }), /transaction has ended/);
  const initial = persistence.loadCatalog();
  const identity = { id: session.id, workspaceId: session.workspaceId };
  persistence.withCatalog((_, commit) => commit({ ...initial, sessions: [], pendingCleanup: [identity] }));
  assert.throws(open, { code: 'conflict' });
  assert.equal(existsSync(file), false);
  {
    using reserved = persistence.reserve([session.id]);
    assert.ok(reserved);
    reserved.createHistory(session, [first]);
    assert.throws(() => reserved.createHistory(session, []), { code: 'EEXIST' });
    persistence.withCatalog((_, commit) => commit(initial));
    assert.throws(open, { code: 'conflict' });
  }
  const original = readFileSync(file);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  appendFileSync(file, '{"seq":2,"type":"plug');
  const torn = readFileSync(file);
  const restored = new SessionFS(paths);
  assert.deepEqual(restored.readHistory(session), [first]);
  assert.deepEqual(readFileSync(file), torn);
  assert.throws(
    () =>
      restored.openWriter(session, () => {
        throw new Error('Invalid session ancestry');
      }),
    /Invalid session ancestry/,
  );
  assert.deepEqual(readFileSync(file), torn);
  restored.openWriter(session, (entries) => assert.deepEqual(entries, [first])).close();
  assert.deepEqual(readFileSync(file), original);
  assert.deepEqual(restored.readEntry(session, first.seq), first);
  const second = { ...first, seq: 2, id: '22222222', parentId: first.id };
  const checksum = createHash('sha256').update(JSON.stringify(second)).digest('hex');
  appendFileSync(file, JSON.stringify({ ...second, checksum }) + '\n' + '{"seq":3');
  persistence.openWriter(session, (entries) => assert.deepEqual(entries, [first, second])).close();
  assert.deepEqual(persistence.readHistory(session), [first, second]);
  const committed = readFileSync(file);
  const headerLength = committed.indexOf(10) + 1;
  for (const length of [committed.length - 1, headerLength, 0]) {
    truncateSync(file, length);
    assert.throws(() => persistence.readHistory(session), /Acknowledged session history is truncated/);
    assert.throws(() => open(), /Acknowledged session history is truncated/);
    assert.deepEqual(readFileSync(file), committed.subarray(0, length));
  }
});

test('unsupported versions, corrupt records and checksum changes fail closed', (t) => {
  const { paths, file, session, open } = fixture(t);
  const writer = open();
  writer.append(first);
  writer.close();
  const original = readFileSync(file, 'utf8');
  const restored = new SessionFS(paths);
  for (const text of [original + '{"invalid":true}\n', original.replace('acknowledged', 'tampered')]) {
    writeFileSync(file, text);
    assert.throws(() => restored.readHistory(session), /Corrupt session log checksum/);
    assert.equal(readFileSync(file, 'utf8'), text);
  }
  const old =
    JSON.stringify({ type: 'session', version: 3, id: session.id, createdAt: session.createdAt }) +
    '\n{"unfinished"';
  writeFileSync(file, old);
  assert.throws(() => new SessionFS(paths).readHistory(session), /Unsupported session log version/);
  assert.equal(readFileSync(file, 'utf8'), old);
});

test('external writes and same-size file replacements are rejected for indexed history', (t) => {
  const { file, session, persistence, open } = fixture(t);
  const writer = open();
  try {
    writer.append(first);
    const original = readFileSync(file);
    appendFileSync(file, 'external write\n');
    const bytes = readFileSync(file);
    assert.throws(() => writer.append(first), /size changed/);
    assert.deepEqual(readFileSync(file), bytes);
    renameSync(file, file + '.old');
    writeFileSync(file, original);
    assert.throws(() => persistence.readHistory(session), /replaced/);
    assert.throws(() => persistence.readEntry(session, first.seq), /replaced/);
    assert.throws(() => open(), /open for writing/);
    assert.throws(() => writer.append(first), /replaced/);
    assert.deepEqual(readFileSync(file), original);
  } finally {
    writer.close();
  }
});

test('both storage providers bind mutations to the reserved IDs and lifetime', (t) => {
  const { session, persistence } = fixture(t);
  const earlier = { ...session, id: '11111111-1111-4111-8111-111111111111' };
  const later = { ...session, id: '22222222-2222-4222-8222-222222222222' };
  const unreserved = { ...session, id: '33333333-3333-4333-8333-333333333333' };
  for (const storage of [persistence, new MemorySessionPersistence()]) {
    const held = storage.reserve([later.id]);
    assert.ok(held);
    try {
      // The failed set must release earlier, even though it was acquired first.
      assert.equal(storage.reserve([later.id, earlier.id]), undefined);
      const request = [earlier.id];
      using available = storage.reserve(request);
      assert.ok(available);
      request[0] = later.id;
      available.createHistory(earlier, [first]);
      assert.throws(() => available.createHistory(earlier, []));
      assert.throws(() => available.createHistory(later, []), { code: 'conflict' });
      assert.throws(() => available.checkRemoval(later), { code: 'conflict' });
      assert.throws(() => available.remove(later), { code: 'conflict' });
      assert.deepEqual(storage.readHistory(earlier), [first]);
      assert.deepEqual(storage.readHistory(later), []);
    } finally {
      held[Symbol.dispose]();
    }
    assert.throws(() => held.createHistory(later, []), { code: 'conflict' });
    assert.throws(() => held.checkRemoval(later), { code: 'conflict' });
    assert.throws(() => held.remove(later), { code: 'conflict' });
    using fresh = storage.reserve([unreserved.id, later.id]);
    assert.ok(fresh);
    // A released handle cannot reuse a reservation opened by another operation.
    assert.throws(() => held.remove(later), { code: 'conflict' });
    fresh.checkRemoval(later);
    fresh.createHistory(later, [first]);
    fresh.remove(later);
    fresh.remove(later);
    assert.deepEqual(storage.readHistory(later), []);
    assert.deepEqual(storage.readHistory(earlier), [first]);
  }
});

test('history and deletion remain absent until written and reject links outside managed storage', (t) => {
  const { file, session, persistence, open } = fixture(t);
  assert.deepEqual(persistence.readHistory(session), []);
  {
    using reserved = persistence.reserve([session.id]);
    assert.ok(reserved);
    reserved.checkRemoval(session);
    reserved.remove(session);
  }
  assert.equal(existsSync(file), false);
  open().close();
  renameSync(file, file + '.old');
  for (const link of [symlinkSync, linkSync]) {
    link(file + '.old', file);
    assert.throws(() => open(), /outside managed storage/);
    using reserved = persistence.reserve([session.id]);
    assert.ok(reserved);
    assert.throws(() => reserved.checkRemoval(session), /outside managed storage/);
    assert.throws(() => reserved.remove(session), /outside managed storage/);
    rmSync(file);
  }
  assert.ok(existsSync(file + '.old'));
  renameSync(file + '.old', file);
  using reserved = persistence.reserve([session.id]);
  assert.ok(reserved);
  reserved.checkRemoval(session);
  reserved.remove(session);
  reserved.remove(session);
  assert.equal(existsSync(file), false);
});
