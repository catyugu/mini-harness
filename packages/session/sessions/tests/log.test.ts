import assert from 'node:assert/strict';
import test from 'node:test';
import { MemorySessionPersistence } from '../../../../test/support/session-persistence.ts';
import { displayRecords } from '../src/projection.ts';
import { SessionRegistry } from '../src/registry.ts';
import type { SessionLogReader } from '../src/log-api.ts';

function fixture(t: test.TestContext) {
  const persistence = new MemorySessionPersistence();
  const sessions = new SessionRegistry(persistence);
  const { id } = sessions.create();
  const reopen = () => {
    sessions.dispose();
    const restored = new SessionRegistry(persistence);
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

test('native records survive reopen and reads cannot mutate the log', (t) => {
  const { sessions, id, reopen } = fixture(t);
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

test('operational entries keep the transcript leaf stable and revision uses compare-and-swap', (t) => {
  const { sessions, id } = fixture(t);
  const log = sessions.log(id);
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

test('display records resolve explicitly selected content on the committed branch', (t) => {
  const { sessions, id, reopen } = fixture(t);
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
