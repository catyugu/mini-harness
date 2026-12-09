import type { Plugin } from 'mini-harness/cordis';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type {
  SessionAttachment,
  SessionCatalog,
  SessionIdentity,
  SessionPersistence,
  SessionRecord,
  SessionEntry,
} from '@mini-harness/sessions/persistence';

export class MemorySessionPersistence implements SessionPersistence {
  private catalog: SessionCatalog = { version: 2, sessions: [] };
  private readonly histories = new Map<string, SessionEntry[]>();
  constructor(private readonly root: string) {}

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
    const directory = join(this.root, session.id);
    mkdirSync(directory, { recursive: true });
    for (const { id, bytes } of files) writeFileSync(join(directory, id), bytes);
  }

  attachmentDirectory(session: SessionRecord) {
    const directory = join(this.root, session.id);
    if (existsSync(directory)) return directory;
  }

  readAttachment(session: SessionRecord, id: string) {
    const file = join(this.root, session.id, id);
    if (existsSync(file)) return readFileSync(file);
  }

  checkRemoval() {}

  remove({ id }: SessionIdentity) {
    this.histories.delete(id);
    rmSync(join(this.root, id), { recursive: true, force: true });
  }
}

export function attachmentRoot(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'mini-harness-test-uploads-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const plugin: Plugin.Object = {
  inject: ['harnessState'],
  provide: ['harnessSessionPersistence'],
  apply(ctx) {
    ctx.provide(
      'harnessSessionPersistence',
      new MemorySessionPersistence(join(ctx.harnessState.paths.home, 'test-uploads')),
    );
  },
};

export default plugin;
