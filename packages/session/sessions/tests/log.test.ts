import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'mini-harness/cordis';
import { sessionPaths, MemorySessionPersistence } from '../../../../test/support/session-persistence.ts';
import { displayRecords } from '../src/projection.ts';
import { SessionRegistry } from '../src/registry.ts';
import type { SessionLogReader } from '../src/log-api.ts';

async function fixture(t: test.TestContext) {
  const paths = sessionPaths(t);
  const persistence = new MemorySessionPersistence();
  const sessions = new SessionRegistry(new Context(), persistence, paths);
  const { id } = await sessions.create();
  const reopen = () => {
    sessions.dispose();
    const restored = new SessionRegistry(new Context(), persistence, paths);
    t.after(() => restored.dispose());
    return restored;
  };
  t.after(() => sessions.dispose());
  return { sessions, id, reopen };
}
const note = (data: string) => ({ type: 'plugin-record' as const, namespace: 'notes', data });
const notes = (log: SessionLogReader, leafId = log.leafId) =>
  log
    .branch(leafId)
    .flatMap((entry) => (entry.type === 'plugin-record' && entry.namespace === 'notes' ? [entry.data] : []));

test('native records survive reopen and reads cannot mutate the log', async (t) => {
  const { sessions, id, reopen } = await fixture(t);
  const log = sessions.log(id);
  log.append(note('question'));
  const payload = { nested: { value: 'answer' } };
  const snapshot = log.append({ ...note('answer'), data: payload });
  payload.nested.value = 'caller edit';
  assert.ok(snapshot.type === 'plugin-record');
  assert.throws(() => ((snapshot.data as typeof payload).nested.value = 'reader edit'), TypeError);
  assert.strictEqual(log.entry(snapshot.id), snapshot);
  assert.strictEqual(log.branch()[1], snapshot);
  const restored = reopen();
  assert.deepEqual(restored.entry(id, snapshot.id), snapshot);
  assert.deepEqual(restored.inspectLog(id, notes), ['question', { nested: { value: 'answer' } }]);
});

test('selection restores a history node without changing the heads', async (t) => {
  const { sessions, id, reopen } = await fixture(t);
  const log = sessions.log(id);
  const first = log.append(note('original'));
  const operational = log.append({
    type: 'plugin-record',
    namespace: 'plugin:fixture',
    category: 'execution',
    data: { value: 'operational record' },
  });
  assert.equal(log.leafId, first.id);
  assert.equal(log.entries().length, 2);
  assert.throws(() => log.appendAt(note('invalid'), operational.id, first.id), /Unknown session branch/);
  assert.throws(() => log.branch(operational.id), /Unknown session branch/);
  const tail = log.append(note('continued'));
  const second = log.appendAt(note('revised'), null, tail.id);
  assert.deepEqual(notes(log), ['revised']);
  assert.throws(() => log.appendAt(note('stale revision'), null, first.id), /Conversation changed/);
  assert.equal(log.leafId, second.id);
  assert.equal(log.branch(first.id)[0]?.id, first.id);
  assert.deepEqual(notes(log, first.id), ['original']);
  assert.deepEqual(log.branch(null), []);
  log.select(null, second.id);
  log.select(first.id, null);
  log.select(first.id, first.id);
  assert.equal(log.entries().length, 6);
  const selection = log.entries().at(-1)!;
  assert.equal(selection.type, 'branch-selection');
  assert.throws(() => log.select(selection.id, first.id), /Unknown session branch/);
  reopen().inspectLog(id, (restored) => {
    assert.equal(restored.leafId, first.id);
    assert.deepEqual(restored.heads(), [tail.id, second.id]);
    assert.deepEqual(notes(restored), ['original']);
  });
});

test('display records resolve explicitly selected content on the committed branch', async (t) => {
  const { sessions, id, reopen } = await fixture(t);
  const log = sessions.log(id);
  log.append(note('before'));
  const owner = { pluginId: 'notes', instanceId: 'notes' };
  const record = log.append({
    type: 'plugin-record',
    namespace: 'plugin:notes',
    data: { note: 'Done' },
    displays: [{ owner, kind: 'progress', title: 'Progress', source: ['data', 'note'] }],
  });
  const branch = reopen().inspectLog(id, (history) => history.branch());
  assert.deepEqual(
    branch.flatMap((entry) => displayRecords(entry)),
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
});
