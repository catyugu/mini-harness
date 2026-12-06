import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemorySessionPersistence } from '../../../test/support/session-persistence.ts';
import { SessionRegistry } from '../src/registry.ts';
import type { SessionChange } from '../src/records.ts';
import type { SessionEntry, SessionIdentity, SessionRecord } from '../src/persistence.ts';

const record = (workspaceId: string | null, overrides: Partial<SessionRecord> = {}): SessionRecord => ({
  id: '11111111-1111-4111-8111-111111111111',
  workspaceId,
  parentId: null,
  title: 'Conversation',
  titleSource: 'manual',
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

test('catalog startup rejects duplicate identities, invalid ancestry, and malformed deletion entries', () => {
  const persistence = new MemorySessionPersistence();
  persistence.commitCatalog({ sessions: [record(null), record(null)] });
  assert.throws(() => new SessionRegistry(persistence), /Invalid conversation index/);
  persistence.commitCatalog({ sessions: [record(null, { parentId: 'missing-parent' })] });
  assert.throws(() => new SessionRegistry(persistence), /Invalid conversation ancestry/);
  persistence.commitCatalog({ sessions: [record(null)], pendingDelete: [record(null)] });
  assert.throws(() => new SessionRegistry(persistence), /Invalid deletion journal/);
});

test('journaled subtree deletion resumes after partial cleanup', async (t) => {
  const unrelated = record(null);
  const parentId = '33333333-3333-4333-8333-333333333333';
  const child = record(null, { id: '22222222-2222-4222-8222-222222222222', parentId });
  const parent = record(null, { id: parentId });
  let interrupted = false;
  class InterruptedRemoval extends MemorySessionPersistence {
    override remove(session: SessionIdentity) {
      if (session.id === child.id && !interrupted) {
        interrupted = true;
        throw new Error('Interrupted cleanup');
      }
      super.remove(session);
    }
  }
  const persistence = new InterruptedRemoval();
  persistence.commitCatalog({ sessions: [parent, child, unrelated] });
  const bytes = Buffer.from('attachment awaiting cleanup');
  const id = createHash('sha256').update(bytes).digest('hex');
  persistence.storeAttachments(child, [{ id, bytes }]);
  const sessions = new SessionRegistry(persistence);
  await assert.rejects(sessions.delete([parent.id]), /Interrupted cleanup/);
  sessions.dispose();
  assert.deepEqual(persistence.readAttachment(child, id), bytes);

  const forgotten: string[] = [];
  const restored = new SessionRegistry(persistence, undefined, async (keys) => {
    forgotten.push(...keys);
  });
  t.after(() => restored.dispose());
  await restored.recoverDeletion();
  assert.deepEqual(restored.list(), [unrelated]);
  assert.deepEqual(forgotten, ['session:' + parent.id, 'session:' + child.id]);
  assert.equal(persistence.readAttachment(child, id), undefined);
  assert.deepEqual(persistence.loadCatalog(), { sessions: [unrelated] });
});

test('an uncertain write suppresses the commit and recovers the persisted leaf on reopen', (t) => {
  class UncertainWrite extends MemorySessionPersistence {
    override openWriter(...args: Parameters<MemorySessionPersistence['openWriter']>) {
      const writer = super.openWriter(...args);
      return {
        ...writer,
        append(entry: SessionEntry) {
          writer.append(entry);
          throw new Error('Lost write acknowledgement');
        },
      };
    }
  }
  const sessions = new SessionRegistry(new UncertainWrite());
  t.after(() => sessions.dispose());
  const session = sessions.create();
  assert.equal(sessions.modifiedAt(session), session.createdAt);
  const log = sessions.log(session.id);
  const commits: SessionEntry[] = [];
  sessions.events.addEventListener('change', (event) => {
    const commit = (event as CustomEvent<SessionChange>).detail.commit;
    if (commit) commits.push(commit.entry);
  });
  assert.throws(() => log.append({ type: 'branch' }), /session diagnostics/);
  assert.equal(log.leafId, null);
  assert.deepEqual(commits, []);
  assert.throws(() => log.append({ type: 'branch' }), /closed/);
  assert.throws(() => sessions.inspectLog(session.id, () => {}), /unavailable/);
  const [recovered] = sessions.log(session.id).branch();
  assert.equal(recovered.seq, 1);
  assert.equal(sessions.modifiedAt(session), recovered.timestamp);
  assert.deepEqual(commits, []);
});
