import { createHash } from 'node:crypto';
import { nativeFile } from '../src/storage.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  existsSync,
  writeFileSync,
  realpathSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getPaths } from '@mini-harness/platform/paths';
import { loadCatalog } from '../src/catalog.ts';
import { SessionRegistry } from '../src/registry.ts';

function fixture(t: test.TestContext) {
  const temp = mkdtempSync(join(tmpdir(), 'mini-harness-sessions-'));
  const paths = getPaths(realpathSync.native(temp), { MINI_HARNESS_HOME: join(temp, 'home') });
  mkdirSync(paths.home, { recursive: true });
  const registry = new SessionRegistry(paths);
  t.after(() => {
    registry.dispose();
    rmSync(temp, { recursive: true, force: true });
  });
  return { temp, paths, registry };
}

test('nested sessions cascade permanent deletion through native logs', async (t) => {
  const { paths, registry } = fixture(t);
  const parent = registry.create({ title: 'root' });
  const child = registry.create({ title: 'worker', parentId: parent.id });
  assert.equal(child.workspaceId, null);
  assert.equal(registry.workspacePath(parent.id), undefined);
  const second = registry.create({ title: 'unrelated' });
  const log = registry.log(child.id);
  log.append({
    type: 'plugin-record',
    namespace: 'test',
    data: 'hello',
  });
  const file = nativeFile(paths, child);
  assert.equal(registry.list().length, 3);
  assert.deepEqual(new Set(registry.descendants([parent.id])), new Set([parent.id, child.id]));
  const deleted = await registry.delete([parent.id]);
  assert.equal(deleted.length, 2);
  assert.deepEqual(
    registry.list().map(({ id }) => id),
    [second.id],
  );
  assert.equal(existsSync(file), false);
  assert.throws(() => log.append({ type: 'branch' }), /closed/);
  await assert.rejects(registry.delete(['does-not-exist']), /Unknown conversation/);
});

test('user interaction waits are independent, follow their lifetime and end on deletion', async (t) => {
  const { registry } = fixture(t);
  const { id } = registry.create();
  const other = registry.create();
  const lifetime = new AbortController();
  const first = registry.waitForUser(id, lifetime.signal);
  const second = registry.waitForUser(id, lifetime.signal);
  assert.equal(registry.waitingForUser(id), true);
  assert.equal(registry.waitingForUser(other.id), false);
  first();
  first();
  assert.equal(registry.waitingForUser(id), true);
  lifetime.abort();
  assert.equal(registry.waitingForUser(id), false);
  second();

  const release = registry.waitForUser(id, new AbortController().signal);
  await registry.delete([id]);
  assert.equal(registry.waitingForUser(id), false);
  release();
});

test('refuses export and deletion through a symlink outside managed storage', async (t) => {
  const { temp, paths, registry } = fixture(t);
  const item = registry.create();
  const foreign = join(temp, 'other.jsonl');
  writeFileSync(foreign, 'keep');
  registry.log(item.id);
  const file = nativeFile(paths, item);
  rmSync(file);
  symlinkSync(foreign, file);
  assert.throws(() => registry.export([item.id]), /outside managed storage/);
  await assert.rejects(registry.delete([item.id]), /outside managed storage/);
  assert.equal(existsSync(foreign), true);
  assert.ok(registry.get(item.id));
});

test('restart finishes a journaled deletion after partial cleanup', async (t) => {
  const { paths, registry } = fixture(t);
  const parent = registry.create();
  const child = registry.create({ parentId: parent.id });
  const unrelated = registry.create();
  registry.log(child.id);
  const childFile = nativeFile(paths, child);
  const bytes = Buffer.from([0, 1, 2]);
  const fileId = createHash('sha256').update(bytes).digest('hex');
  registry.storeAttachments(child.id, [{ id: fileId, bytes }]);
  const directory = registry.attachmentDirectory(child.id);
  assert.ok(directory);
  assert.deepEqual(registry.readAttachment(child.id, fileId), bytes);
  registry.dispose();
  writeFileSync(
    paths.registry,
    JSON.stringify({
      sessions: [unrelated],
      pendingDelete: [
        { id: parent.id, workspaceId: parent.workspaceId },
        { id: child.id, workspaceId: child.workspaceId },
      ],
    }),
  );
  const forgotten: string[] = [];
  const restored = new SessionRegistry(paths, undefined, undefined, async (keys) => {
    forgotten.push(...keys);
  });
  t.after(() => restored.dispose());
  await restored.recoverDeletion();
  assert.deepEqual(
    restored.list().map(({ id }) => id),
    [unrelated.id],
  );
  assert.equal(existsSync(childFile), false);
  assert.equal(existsSync(directory), false);
  assert.deepEqual(new Set(forgotten), new Set(['session:' + parent.id, 'session:' + child.id]));
});

test('export includes all branches and rejects in-flight sessions', (t) => {
  const { registry } = fixture(t);
  const session = registry.create();
  const log = registry.log(session.id);
  const bytes = Buffer.from([0, 1, 2]);
  const fileId = createHash('sha256').update(bytes).digest('hex');
  registry.storeAttachments(session.id, [{ id: fileId, bytes }]);
  const first = log.append({
    type: 'plugin-record',
    namespace: 'test',
    data: 'original',
    attachments: [fileId],
  });
  log.fork(
    {
      type: 'plugin-record',
      namespace: 'test',
      data: 'revision',
    },
    null,
    first.id,
  );
  const [exported] = registry.export([session.id]);
  assert.ok(exported.log.includes(first.id));
  assert.deepEqual(exported.attachments, { [fileId]: bytes.toString('base64') });
  assert.ok(exported.log.includes('original') && exported.log.includes('revision'));
  const release = registry.beforeDelete({ quiesce: async () => {}, busy: () => true });
  assert.throws(() => registry.export([session.id]), /Stop active/);
  release();
});

test('a corrupt log is isolated, remains deletable and never creates a log for an unopened session', async (t) => {
  const { paths, registry } = fixture(t);
  const damaged = registry.create({ title: 'Damaged' });
  const healthy = registry.create({ title: 'Healthy' });
  const unopened = registry.create();
  registry.log(damaged.id);
  const invalid = nativeFile(paths, damaged);
  const intact = registry.log(healthy.id).append({
    type: 'plugin-record',
    namespace: 'test',
    data: 'intact',
  });
  registry.dispose();
  appendFileSync(invalid, '{"checksum":"bad"}\n');
  const restored = new SessionRegistry(paths);
  t.after(() => restored.dispose());
  assert.equal(restored.list().length, 3);
  assert.deepEqual(
    restored.inspectLog(unopened.id, (log) => log.entries()),
    [],
  );
  assert.equal(existsSync(nativeFile(paths, unopened, false)), false);
  const entry = restored.entry(healthy.id, intact.id);
  assert.ok(entry?.type === 'plugin-record');
  assert.equal(entry.data, 'intact');
  assert.throws(() => restored.log(damaged.id), /session diagnostics/);
  assert.throws(() => restored.inspectLog(damaged.id, (log) => log.entries()), /session diagnostics/);
  assert.deepEqual(restored.diagnostics(), [{ id: damaged.id, message: 'Corrupt session log checksum' }]);
  assert.deepEqual(await restored.delete([damaged.id]), [damaged.id]);
  assert.equal(existsSync(invalid), false);
  assert.deepEqual(restored.diagnostics(), []);
});

const record = (workspaceId: string | null, overrides: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  workspaceId,
  parentId: null,
  title: 'Conversation',
  titleSource: 'manual',
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

test('catalog startup rejects duplicate identities and invalid ancestry', (t) => {
  const { paths, registry } = fixture(t);
  registry.dispose();
  const workspace = null;
  writeFileSync(paths.registry, JSON.stringify({ sessions: [record(workspace), record(workspace)] }));
  assert.throws(() => loadCatalog(paths), /Invalid conversation index/);
  writeFileSync(
    paths.registry,
    JSON.stringify({
      sessions: [
        record(workspace, {
          id: '22222222-2222-4222-8222-222222222222',
          parentId: '33333333-3333-4333-8333-333333333333',
        }),
      ],
    }),
  );
  assert.throws(() => loadCatalog(paths), /Invalid conversation ancestry/);
});

test('a valid catalog keeps the deletion journal and rejects a partial one', (t) => {
  const { paths, registry } = fixture(t);
  registry.dispose();
  const workspace = null;
  const session = record(workspace);
  const pendingDelete = [{ id: session.id, workspaceId: workspace }];
  writeFileSync(paths.registry, JSON.stringify({ sessions: [], pendingDelete }));
  assert.deepEqual(loadCatalog(paths), { sessions: [], pendingDelete });
  writeFileSync(paths.registry, JSON.stringify({ sessions: [], pendingDelete: { id: session.id } }));
  assert.throws(() => loadCatalog(paths), /Invalid deletion journal/);
});
