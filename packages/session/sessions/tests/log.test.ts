import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'mini-harness/cordis';
import { sessionPaths, MemorySessionPersistence } from '../../../../test/support/session-persistence.ts';
import type { SessionHistoryPosition } from '../src/records.ts';
import { branchEntries, defineProjection, displayRecords } from '../src/projection.ts';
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

test('shared projections reduce append suffixes, rebuild selected branches and reuse native indexes', async (t) => {
  const { sessions, id, reopen } = await fixture(t);
  const log = sessions.log(id);
  let applied = 0;
  const reduce = defineProjection({
    source: 'branch-log',
    initial: () => [] as string[],
    apply(values, entry) {
      applied++;
      if (entry.type === 'plugin-record') values.push(String(entry.data));
    },
    view: (values) => [...values],
  });
  const first = log.append(note('first'));
  log.append({ ...note('first operation'), category: 'execution' });
  assert.deepEqual(reduce(log), ['first', 'first operation']);
  assert.equal(applied, 2);
  assert.strictEqual(reduce(log), reduce(log));
  assert.equal(applied, 2);
  const second = log.append(note('second'));
  log.append({ ...note('second operation'), category: 'execution' });
  assert.deepEqual(reduce(log), ['first', 'first operation', 'second', 'second operation']);
  assert.equal(applied, 4);
  log.select(first.id, second.id);
  assert.deepEqual(reduce(log), ['first', 'first operation']);
  const other = log.append(note('other'));
  log.append({ ...note('other operation'), category: 'execution' });
  assert.deepEqual(reduce(log), ['first', 'first operation', 'other', 'other operation']);
  assert.deepEqual([...branchEntries(log).keys()], [first.id, other.id]);
  assert.deepEqual(reduce(log, second.id), ['first', 'first operation', 'second', 'second operation']);
  const inspected = reopen();
  assert.deepEqual(
    inspected.inspectLog(id, (reader) => reduce(reader)),
    reduce(log),
  );
  const reduced = applied;
  inspected.inspectLog(id, (reader) => reduce(reader));
  assert.equal(applied, reduced, 'Read-only inspection preserves the projection source identity');

  let reads = 0;
  const indexed = defineProjection<Map<string, string>, string[], SessionHistoryPosition>({
    source: 'log',
    initial: () => new Map(),
    apply(values, entry) {
      if (entry.type === 'plugin-record') values.set(entry.key!, String(entry.data));
    },
    view: (values) => [...values.values()],
  });
  const restored = reopen();
  const read = () =>
    indexed.indexed(restored.historyPosition(id)!, (after) => {
      reads++;
      return restored.pluginRecords(id, 'indexed', { after });
    });
  assert.deepEqual(read(), []);
  assert.deepEqual(read(), []);
  assert.equal(reads, 1);
  const writer = restored.log(id);
  writer.append({ ...note('indexed value'), namespace: 'indexed', category: 'execution', key: 'latest' });
  assert.deepEqual(read(), ['indexed value']);
  assert.equal(reads, 2);
  writer.append({ ...note('replacement'), namespace: 'indexed', category: 'execution', key: 'latest' });
  assert.deepEqual(read(), ['replacement']);
  assert.equal(reads, 3);
});

test('failed projection folds rebuild from committed history before retry', async (t) => {
  const { sessions, id } = await fixture(t);
  const log = sessions.log(id);
  let failure: 'apply' | 'view' | undefined;
  const read = defineProjection({
    source: 'log',
    initial: () => [] as string[],
    apply(values, entry) {
      if (entry.type !== 'plugin-record') return;
      if (failure === 'apply' && entry.data === 'third') throw new Error('Projection apply failed');
      values.push(String(entry.data));
    },
    view(values) {
      if (failure === 'view') throw new Error('Projection view failed');
      return [...values];
    },
  });
  log.append(note('first'));
  assert.deepEqual(read(log), ['first']);
  log.append(note('second'));
  log.append(note('third'));
  failure = 'apply';
  assert.throws(() => read(log), /Projection apply failed/);
  failure = undefined;
  assert.deepEqual(read(log), ['first', 'second', 'third']);
  log.append(note('fourth'));
  failure = 'view';
  assert.throws(() => read(log), /Projection view failed/);
  failure = undefined;
  assert.deepEqual(read(log), ['first', 'second', 'third', 'fourth']);
});

test('anchored execution displays preserve branch identity, survive reopen and are excluded from forks', async (t) => {
  const { sessions, id, reopen } = await fixture(t);
  const log = sessions.log(id);
  const origin = log.append(note('origin'));
  const record = {
    type: 'plugin-record' as const,
    category: 'execution' as const,
    namespace: 'tasks/fixture',
    data: { state: 'running' },
    displays: [
      {
        owner: { pluginId: 'notes', instanceId: 'notes' },
        id: 'task-fixture',
        kind: 'command',
        title: 'Fixture task',
        source: ['data'],
      },
    ],
  };
  log.appendAt(record, origin.id, origin.id);
  assert.equal(log.leafId, origin.id);
  assert.deepEqual(log.heads(), [origin.id]);
  const checkpoint = log.append(note('checkpoint'));
  log.appendAt({ ...record, data: { state: 'completed' } }, origin.id, checkpoint.id);
  assert.equal(log.leafId, checkpoint.id);
  assert.deepEqual(log.heads(), [checkpoint.id]);
  assert.throws(() => log.appendAt(record, origin.id, origin.id), /Conversation changed/);
  assert.throws(
    () => log.append({ ...record, category: 'state', key: 'state' }),
    /Invalid plugin record category/,
  );
  assert.throws(
    () => log.appendAt({ ...note('state'), category: 'state', key: 'state' }, origin.id, checkpoint.id),
    /Expected a history or execution record/,
  );
  const projection = defineProjection({
    source: 'branch-log',
    initial: () => [] as string[],
    apply(values, entry) {
      for (const display of displayRecords(entry)) values.push(JSON.stringify(display.content));
    },
    view: (values) => [...values],
  });
  const expected = [JSON.stringify({ state: 'running' }), JSON.stringify({ state: 'completed' })];
  assert.deepEqual(projection(log), expected);
  log.select(origin.id, checkpoint.id);
  assert.deepEqual(projection(log), expected, 'the task completion remains at its original branch position');
  log.select(null, origin.id);
  assert.deepEqual(projection(log), [], 'another branch does not inherit task facts');
  log.select(checkpoint.id, null);
  const fork = await sessions.fork({ sessionId: id, entryId: checkpoint.id });
  assert.equal(sessions.pluginRecords(fork.id, 'tasks/fixture').length, 0);
  const restored = reopen();
  assert.deepEqual(restored.inspectLog(id, projection), expected);
  assert.equal(
    restored.inspectLog(id, (log) => log.leafId),
    checkpoint.id,
  );
});
