import type { Plugin } from '@mini-harness/cordis';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { HashedBytes } from '@mini-harness/platform/content-address';
import type {
  SessionCatalog,
  SessionIdentity,
  SessionPersistence,
  SessionRecord,
  SessionEntry,
} from '@mini-harness/sessions/persistence';

export class MemorySessionPersistence implements SessionPersistence {
  private catalog: SessionCatalog = { version: 3, sessions: [] };
  private readonly histories = new Map<string, SessionEntry[]>();
  private readonly attachments = new Map<string, Map<string, Buffer>>();

  withCatalog<T>(change: (catalog: SessionCatalog, commit: (next: SessionCatalog) => void) => T): T {
    return change(this.catalog, (next) => this.commitCatalog(next));
  }

  reserve() {
    return { [Symbol.dispose]() {} };
  }

  historyChanged() {
    return false;
  }

  loadCatalog() {
    return this.catalog;
  }

  commitCatalog(catalog: SessionCatalog) {
    this.catalog = structuredClone(catalog);
  }

  readHistory({ id }: SessionRecord) {
    return structuredClone(this.histories.get(id) ?? []);
  }

  readEntry({ id }: SessionRecord, seq: number) {
    const entry = this.histories.get(id)?.[seq - 1];
    if (!entry) throw new Error('Missing stored entry');
    return structuredClone(entry);
  }

  createHistory(session: SessionRecord, entries: readonly SessionEntry[]) {
    if (this.histories.has(session.id)) throw new Error('History already exists');
    this.histories.set(session.id, structuredClone([...entries]));
  }

  openWriter(session: SessionRecord, validate: Parameters<SessionPersistence['openWriter']>[1]) {
    validate(this.readHistory(session));
    const entries = this.histories.get(session.id) ?? [];
    this.histories.set(session.id, entries);
    return {
      append: (entry: SessionEntry) => entries.push(structuredClone(entry)),
      close() {},
    };
  }

  storeAttachments(session: SessionIdentity, files: readonly HashedBytes[]) {
    const uploads = this.attachments.get(session.id) ?? new Map<string, Buffer>();
    this.attachments.set(session.id, uploads);
    for (const { id, bytes } of files) {
      const existing = uploads.get(id);
      if (existing && !existing.equals(bytes)) throw new Error('Conflicting stored attachment');
      uploads.set(id, Buffer.from(bytes));
    }
  }

  readAttachment(session: SessionIdentity, contentId: string) {
    const bytes = this.attachments.get(session.id)?.get(contentId);
    return bytes && Buffer.from(bytes);
  }

  checkRemoval() {}

  remove({ id }: SessionIdentity) {
    this.histories.delete(id);
    this.attachments.delete(id);
  }
}

export function sessionPaths(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-test-uploads-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { home: root, cwd: root };
}

const plugin: Plugin.Object = {
  provide: ['harnessSessionPersistence'],
  apply(ctx) {
    ctx.provide('harnessSessionPersistence', new MemorySessionPersistence());
  },
};

export default plugin;

export function loseCatalogAcknowledgement(
  t: TestContext,
  storage: SessionPersistence,
  matches: (catalog: SessionCatalog) => boolean,
) {
  const transact = storage.withCatalog.bind(storage);
  return t.mock.method(storage, 'withCatalog', (change: Parameters<typeof transact>[0]) =>
    transact((current, commit) =>
      change(current, (next) => {
        commit(next);
        if (matches(next)) throw new Error('Lost catalog acknowledgement');
      }),
    ),
  );
}
