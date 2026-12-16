import type { Plugin } from '@mini-harness/cordis';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { HashedBytes } from '@mini-harness/platform/content-address';
import { DomainError } from '@mini-harness/platform/errors';
import type {
  SessionCatalog,
  SessionIdentity,
  SessionPersistence,
  SessionRecord,
  SessionReservation,
  SessionEntry,
} from '@mini-harness/sessions/persistence';

export class MemorySessionPersistence implements SessionPersistence {
  private readonly held = new Set<string>();
  private catalog: SessionCatalog = { version: 3, sessions: [] };
  private readonly histories = new Map<string, SessionEntry[]>();
  private readonly attachments = new Map<string, Map<string, Buffer>>();

  withCatalog<T>(change: (catalog: SessionCatalog, commit: (next: SessionCatalog) => void) => T): T {
    return change(this.catalog, (next) => this.commitCatalog(next));
  }

  private hold(ids: readonly string[]) {
    const scope = new Set(ids);
    if ([...scope].some((id) => this.held.has(id))) return;
    for (const id of scope) this.held.add(id);
    return scope;
  }

  private release(scope: Set<string>) {
    for (const id of scope) this.held.delete(id);
    scope.clear();
  }

  reserve(ids: readonly string[]): SessionReservation | undefined {
    const scope = this.hold(ids);
    if (!scope) return;
    const requireHeld = ({ id }: SessionIdentity) => {
      if (!scope.has(id)) throw new DomainError('conflict', 'Conversation is not reserved by this handle');
    };
    return {
      [Symbol.dispose]: () => this.release(scope),
      createHistory: (session, entries) => {
        requireHeld(session);
        if (this.histories.has(session.id)) throw new Error('History already exists');
        this.histories.set(session.id, structuredClone([...entries]));
      },
      checkRemoval: requireHeld,
      remove: (session) => {
        requireHeld(session);
        this.histories.delete(session.id);
        this.attachments.delete(session.id);
      },
    };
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

  openWriter(session: SessionRecord, validate: Parameters<SessionPersistence['openWriter']>[1]) {
    const scope = this.hold([session.id]);
    if (!scope) throw new DomainError('conflict', 'Conversation is open for writing');
    try {
      const current = this.catalog.sessions.find(({ id }) => id === session.id);
      if (current?.createdAt !== session.createdAt)
        throw new DomainError('conflict', 'Conversation changed before opening its history');
      validate(this.readHistory(session));
      const entries = this.histories.get(session.id) ?? [];
      this.histories.set(session.id, entries);
      return {
        append(entry: SessionEntry) {
          if (!scope.has(session.id)) throw new Error('Session writer is closed');
          entries.push(structuredClone(entry));
        },
        close: () => this.release(scope),
      };
    } catch (error) {
      this.release(scope);
      throw error;
    }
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
