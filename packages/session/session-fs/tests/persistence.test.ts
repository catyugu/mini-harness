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

test('only writable recovery removes an incomplete tail after validating the prefix', (t) => {
  const { paths, file, session, persistence, open } = fixture(t);
  const writer = open();
  writer.append(first);
  writer.close();
  const original = readFileSync(file);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  appendFileSync(file, '{"seq":2,"type":"plug');
  const torn = readFileSync(file);
  const restored = new SessionFS(paths);
  assert.deepEqual(restored.readHistory(session), [first]);
  assert.deepEqual(readFileSync(file), torn);
  assert.throws(
    () =>
      restored.recoverHistory(session, () => {
        throw new Error('Invalid session ancestry');
      }),
    /Invalid session ancestry/,
  );
  assert.deepEqual(readFileSync(file), torn);
  restored.recoverHistory(session, (entries) => assert.deepEqual(entries, [first]));
  assert.deepEqual(readFileSync(file), original);
  assert.deepEqual(restored.readEntry(session, first.seq), first);
  const second = { ...first, seq: 2, id: '22222222', parentId: first.id };
  const checksum = createHash('sha256').update(JSON.stringify(second)).digest('hex');
  appendFileSync(file, JSON.stringify({ ...second, checksum }) + '\n' + '{"seq":3');
  persistence.openWriter(session, (entries) => assert.deepEqual(entries, [first, second])).close();
  assert.deepEqual(persistence.readHistory(session), [first, second]);
});

test('older log versions are rejected before recovery can modify the file', (t) => {
  const { paths, file, session, open } = fixture(t);
  open().close();
  const old =
    JSON.stringify({ type: 'session', version: 2, id: session.id, createdAt: session.createdAt }) +
    '\n{"unfinished"';
  writeFileSync(file, old);
  const restored = new SessionFS(paths);
  assert.throws(() => restored.recoverHistory(session, () => {}), /Unsupported session log version/);
  assert.equal(readFileSync(file, 'utf8'), old);
});

test('complete corrupt records and checksum changes fail closed', (t) => {
  const { paths, file, session, open } = fixture(t);
  const writer = open();
  writer.append(first);
  writer.close();
  const original = readFileSync(file, 'utf8');
  const restored = new SessionFS(paths);
  for (const text of [original + '{"invalid":true}\n', original.replace('acknowledged', 'tampered')]) {
    writeFileSync(file, text);
    assert.throws(() => restored.recoverHistory(session, () => {}), /Corrupt session log checksum/);
    assert.equal(readFileSync(file, 'utf8'), text);
  }
});

test('recovery rejects each truncation of the acknowledged prefix', (t) => {
  const { file, session, persistence, open } = fixture(t);
  const writer = open();
  writer.append(first);
  writer.close();
  const original = readFileSync(file);
  const headerLength = original.indexOf(10) + 1;
  for (const length of [original.length - 1, headerLength, 0]) {
    truncateSync(file, length);
    assert.throws(
      () => persistence.recoverHistory(session, () => {}),
      /Acknowledged session history is truncated/,
    );
    assert.throws(() => open(), /Acknowledged session history is truncated/);
    assert.deepEqual(readFileSync(file), original.subarray(0, length));
  }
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
    assert.throws(() => open(), /replaced/);
    assert.throws(() => writer.append(first), /replaced/);
    assert.deepEqual(readFileSync(file), original);
  } finally {
    writer.close();
  }
});

test('history and deletion reject symlinks and hardlinks outside managed storage', (t) => {
  const { file, session, persistence, open } = fixture(t);
  open().close();
  renameSync(file, file + '.old');
  for (const link of [symlinkSync, linkSync]) {
    link(file + '.old', file);
    assert.throws(() => open(), /outside managed storage/);
    assert.throws(() => persistence.checkRemoval(session), /outside managed storage/);
    assert.throws(() => persistence.remove(session), /outside managed storage/);
    rmSync(file);
  }
  assert.ok(existsSync(file + '.old'));
});

test('missing histories stay absent and attachment cleanup is repeatable', (t) => {
  const { file, session, persistence } = fixture(t);
  persistence.recoverHistory(session, (entries) => assert.deepEqual(entries, []));
  assert.deepEqual(persistence.readHistory(session), []);
  assert.equal(existsSync(file), false);
  const bytes = Buffer.from([0, 1, 2]);
  const id = createHash('sha256').update(bytes).digest('hex');
  persistence.storeAttachments(session, [{ id, bytes }]);
  assert.deepEqual(persistence.readAttachment(session, id), bytes);
  writeFileSync(join(file.slice(0, -'.jsonl'.length), 'attachments', id), 'corruption');
  assert.throws(() => persistence.storeAttachments(session, [{ id, bytes }]), /does not match/);
  persistence.checkRemoval(session);
  persistence.remove(session);
  persistence.remove(session);
  assert.equal(persistence.readAttachment(session, id), undefined);
});
