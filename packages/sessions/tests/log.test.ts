import { displayRecords } from '../src/projection.ts';
import assert from 'node:assert/strict';
import {
  appendFileSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { SessionLog } from '../src/log.ts';

function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-log-'));
  const file = join(root, 'session.jsonl');
  const opened: SessionLog[] = [];
  const open = () => {
    const log = new SessionLog(file, 'conversation');
    opened.push(log);
    return log;
  };
  t.after(() => {
    for (const log of opened) log.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, file, open };
}
const note = (data: string) => ({ type: 'plugin-record' as const, namespace: 'notes', data });
const notes = (log: SessionLog, leafId = log.leafId) =>
  log
    .branch(leafId)
    .flatMap((entry) => (entry.type === 'plugin-record' && entry.namespace === 'notes' ? [entry.data] : []));

test('native records survive reopen and reads cannot mutate the log', (t) => {
  const { open, file } = fixture(t);
  const log = open();
  log.append(note('question'));
  const payload = { nested: { value: 'answer' } };
  const snapshot = log.append({ ...note('answer'), data: payload });
  payload.nested.value = 'caller edit';
  assert.ok(snapshot.type === 'plugin-record');
  assert.throws(() => ((snapshot.data as typeof payload).nested.value = 'reader edit'), TypeError);
  assert.strictEqual(log.entry(snapshot.id), snapshot);
  assert.strictEqual(log.branch()[1], snapshot);
  const [header, ...records] = readFileSync(file, 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(header.version, 1);
  assert.ok(records.every((record) => !Object.hasOwn(record, 'version')));
  log.close();
  assert.deepEqual(notes(open()), ['question', { nested: { value: 'answer' } }]);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('operational entries keep the transcript leaf stable and revision uses compare-and-swap', (t) => {
  const { open } = fixture(t);
  const log = open();
  const first = log.append(note('original'));
  log.append({
    type: 'plugin-record',
    namespace: 'plugin:fixture',
    scope: 'session',
    data: { value: 'operational record' },
  });
  assert.equal(log.leafId, first.id);
  assert.equal(log.entries().length, 2);
  const second = log.fork(note('revised'), null, first.id);
  assert.deepEqual(notes(log), ['revised']);
  assert.throws(() => log.fork(note('stale revision'), null, first.id), /Conversation changed/);
  assert.equal(log.leafId, second.id);
  assert.equal(log.branch(first.id)[0].id, first.id);
  assert.deepEqual(notes(log, first.id), ['original']);
  assert.deepEqual(log.branch(null), []);
  assert.equal(log.leafId, second.id);
});

test('recovery discards only a torn final record and preserves every acknowledged record', (t) => {
  const { open, file } = fixture(t);
  let log = open();
  log.append(note('durable'));
  log.close();
  const original = readFileSync(file, 'utf8');
  appendFileSync(file, '{"seq":2,"type":"plug');
  log = open();
  assert.equal(readFileSync(file, 'utf8'), original);
  log.append(note('after recovery'));
  log.close();
  assert.deepEqual(notes(open()), ['durable', 'after recovery']);
});

test('complete corrupt records fail closed without truncating history', (t) => {
  const { open, file } = fixture(t);
  const log = open();
  log.append(note('durable'));
  log.close();
  appendFileSync(file, '{"invalid":true}\n');
  const bytes = readFileSync(file);
  assert.throws(() => open(), /Corrupt session log/);
  assert.deepEqual(readFileSync(file), bytes);
});

test('checksum changes fail closed even when the record remains valid JSON', (t) => {
  const { open, file } = fixture(t);
  const log = open();
  log.append(note('original'));
  log.close();
  writeFileSync(file, readFileSync(file, 'utf8').replace('original', 'tampered'));
  assert.throws(() => open(), /checksum/);
});

test('a writer refuses an externally changed file size without overwriting any bytes', (t) => {
  const { open, file } = fixture(t);
  const log = open();
  log.append(note('acknowledged'));
  appendFileSync(file, 'external write\n');
  const bytes = readFileSync(file);
  assert.throws(() => log.serialize(), /size changed/);
  assert.throws(() => log.append(note('must not overwrite')), /size changed/);
  assert.throws(() => log.serialize(), /closed/);
  assert.deepEqual(readFileSync(file), bytes);
});

test('log writers reject symlinks, hardlinks, and replaced paths', (t) => {
  const { open, file, root } = fixture(t);
  const log = open();
  log.append(note('safe'));
  renameSync(file, join(root, 'old.jsonl'));
  writeFileSync(file, 'unrelated');
  assert.throws(() => log.append(note('late')), /replaced/);
  assert.throws(() => log.serialize(), /closed/);
  rmSync(file);
  symlinkSync(join(root, 'old.jsonl'), file);
  assert.throws(() => open());
  rmSync(file);
  linkSync(join(root, 'old.jsonl'), file);
  assert.throws(() => open(), /outside managed storage/);
});

test('display records resolve explicitly selected content on the committed branch', (t) => {
  const { open } = fixture(t);
  let log = open();
  const first = log.append(note('before'));
  const owner = { pluginId: 'notes', instanceId: 'notes' };
  const record = log.append({
    type: 'plugin-record',
    namespace: 'plugin:notes',
    data: { note: 'Done' },
    displays: [{ owner, kind: 'progress', title: 'Progress', source: ['data', 'note'] }],
  });
  log.close();
  log = open();
  assert.deepEqual(
    log.branch().flatMap((entry) => displayRecords(entry)),
    [
      {
        type: 'record',
        id: record.id,
        plugin: 'notes',
        instanceId: 'notes',
        kind: 'progress',
        title: 'Progress',
        content: 'Done',
      },
    ],
  );
  assert.equal(log.branch(first.id).flatMap((entry) => displayRecords(entry)).length, 0);
  assert.deepEqual(notes(log), ['before']);
});
