import type { Plugin } from 'mini-harness/cordis';
import {
  sessionCatalogVersion,
  type SessionAttachment,
  type SessionCatalog,
  type SessionIdentity,
  type SessionPersistence,
  type SessionRecord,
  type SessionEntry,
} from '@mini-harness/sessions/persistence';

export class MemorySessionPersistence implements SessionPersistence {
  private catalog: SessionCatalog = { version: sessionCatalogVersion, sessions: [] };
  private readonly histories = new Map<string, SessionEntry[]>();
  private readonly attachments = new Map<string, Map<string, Buffer>>();

  loadCatalog() {
    return structuredClone(this.catalog);
  }

  commitCatalog(catalog: SessionCatalog) {
    this.catalog = structuredClone(catalog);
  }

  recoverHistory(session: SessionRecord, validate: Parameters<SessionPersistence['recoverHistory']>[1]) {
    validate(this.readHistory(session));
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
    validate(this.readHistory(session));
    const entries = this.histories.get(session.id) ?? [];
    this.histories.set(session.id, entries);
    return {
      append: (entry: SessionEntry) => entries.push(structuredClone(entry)),
      close() {},
    };
  }

  storeAttachments(session: SessionRecord, files: readonly SessionAttachment[]) {
    const attachments = this.attachments.get(session.id) ?? new Map<string, Buffer>();
    for (const { id, bytes } of files) attachments.set(id, Buffer.from(bytes));
    this.attachments.set(session.id, attachments);
  }

  readAttachment(session: SessionRecord, id: string) {
    const bytes = this.attachments.get(session.id)?.get(id);
    return bytes && Buffer.from(bytes);
  }

  checkRemoval() {}

  remove({ id }: SessionIdentity) {
    this.histories.delete(id);
    this.attachments.delete(id);
  }
}

const plugin: Plugin.Object = {
  provide: ['harnessSessionPersistence'],
  apply(ctx) {
    ctx.provide('harnessSessionPersistence', new MemorySessionPersistence());
  },
};

export default plugin;
