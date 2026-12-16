import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import type { Plugin } from '@mini-harness/cordis';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { ContentFile, sha256 } from '@mini-harness/platform/content-address';
import type {
  AttachmentSource,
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

  attachmentSize(session: SessionIdentity, id: string) {
    return this.attachments.get(session.id)?.get(id)?.length;
  }

  openAttachment(session: SessionIdentity, id: string) {
    const bytes = this.readAttachment(session, id);
    if (bytes) return { size: bytes.length, body: Readable.from([bytes]) };
  }

  storeAttachments(session: SessionIdentity, files: readonly AttachmentSource[]) {
    const uploads = this.attachments.get(session.id) ?? new Map<string, Buffer>();
    this.attachments.set(session.id, uploads);
    for (const file of files) {
      const { id } = file;
      const bytes = 'from' in file ? this.readAttachment(file.from, id) : readFileSync(file.path);
      if (!bytes || sha256(bytes) !== id) throw new Error('Invalid attachment content identity');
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

export function stageFile(home: string, bytes: Buffer) {
  return ContentFile.write(join(home, randomUUID()), Readable.from([bytes]), new AbortController().signal);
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
