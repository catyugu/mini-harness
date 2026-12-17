import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from '@mini-harness/cordis';
import { MemorySessionPersistence } from '../../../../test/support/session-persistence.ts';
import type { PluginRecordQuery, SessionHistoryPosition } from '../src/index.ts';
import { branchEntry, defineProjection, displayRecords } from '../src/projection.ts';
import { SessionRegistry } from '../src/registry.ts';
import type { SessionLogReader } from '../src/log-api.ts';

async function fixture(t: test.TestContext) {
  const paths = { cwd: process.cwd() };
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

test('native records and their selected display content survive reopen without mutation', async (t) => {
  const { sessions, id, reopen } = await fixture(t);
  const log = sessions.log(id);
  log.append(note('question'));
  const payload = { nested: { value: 'answer' } };
  const snapshot = log.append({
    ...note('answer'),
    data: payload,
    displays: [
      {
        owner: { pluginId: 'notes', instanceId: 'notes' },
        kind: 'progress',
        title: 'Progress',
        source: ['data', 'nested', 'value'],
      },
    ],
  });
  payload.nested.value = 'caller edit';
  assert.ok(snapshot.type === 'plugin-record');
  assert.throws(() => ((snapshot.data as typeof payload).nested.value = 'reader edit'), TypeError);
  assert.strictEqual(log.entry(snapshot.id), snapshot);
  assert.strictEqual(log.branch()[1], snapshot);
  const restored = reopen();
  assert.deepEqual(restored.entry(id, snapshot.id), snapshot);
  assert.deepEqual(restored.inspectLog(id, notes), ['question', { nested: { value: 'answer' } }]);
  assert.deepEqual(
    restored.inspectLog(id, (history) => history.branch().flatMap(displayRecords)),
    [
      {
        type: 'record',
        id: snapshot.id,
        plugin: 'notes',
        instanceId: 'notes',
        kind: 'progress',
        title: 'Progress',
        content: 'answer',
      },
    ],
  );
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
  assert.deepEqual(
    [first.id, second.id, other.id].map((id) => branchEntry(log, id)?.id),
    [first.id, undefined, other.id],
  );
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
      if (entry.type === 'plugin-record' && entry.key) values.set(entry.key, String(entry.data));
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

  const b = writer.append({ ...note('B'), key: 'note:b' });
  writer.append({ ...note('C'), key: 'note:c' });
  writer.append({ ...note('A'), key: 'note:a' });
  const updated = writer.append({ ...note('B2'), key: 'note:b' });
  writer.select(b.id, updated.id);
  for (const source of [restored, reopen()]) {
    const latest = (query: PluginRecordQuery) =>
      source.pluginRecords(id, 'notes', query).map(({ data }) => data);
    assert.deepEqual(latest({ keyPrefix: 'note:' }), ['C', 'A', 'B2']);
    assert.deepEqual(latest({ after: b.seq, limit: 2 }), ['A', 'B2']);
    assert.deepEqual(latest({ key: 'note:b' }), ['B2']);
    assert.deepEqual(latest({ keyPrefix: 'note:', after: updated.seq }), []);
    assert.deepEqual(latest({ limit: 0 }), []);
    assert.deepEqual(source.inspectLog(id, notes).at(-1), 'B');
  }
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
