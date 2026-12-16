import { Readable } from 'node:stream';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { ContentFile, sha256 } from '@mini-harness/platform/content-address';
import type { Plugin } from '@mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import { randomUUID } from 'node:crypto';
import { freezeJson } from '@mini-harness/platform/json';
import type {
  AttachmentSource,
  SessionPersistence,
  SessionRecord,
  SessionSnapshot,
  SessionReader,
  SessionWriter,
  SessionSnapshotInput,
  SessionEntry,
} from '@mini-harness/sessions/persistence';

interface Stored {
  snapshot: SessionSnapshot;
  entries: SessionEntry[];
  uploads: Map<string, Buffer>;
}

type Forget = Parameters<SessionPersistence['recover']>[0];

function conflict(): never {
  throw new DomainError('conflict', 'Conversation changed or is in use');
}

export class MemorySessionPersistence implements SessionPersistence {
  private readonly held = new Set<string>();
  private readonly sessions = new Map<string, Stored>();
  private readonly pending = new Set<string>();

  stat(id: string) {
    return this.sessions.get(id)?.snapshot;
  }
  list() {
    return [...this.sessions.values()].map(({ snapshot }) => snapshot);
  }

  private require({ record, generation }: SessionSnapshot) {
    const stored = this.sessions.get(record.id);
    if (stored?.snapshot.generation !== generation) conflict();
    return stored;
  }

  private uploadBytes(file: AttachmentSource) {
    const bytes = 'from' in file ? this.require(file.from).uploads.get(file.id) : readFileSync(file.path);
    if (!bytes || sha256(bytes) !== file.id) throw new Error('Invalid attachment content identity');
    return Buffer.from(bytes);
  }

  create({ record, entries, attachments, owner }: SessionSnapshotInput) {
    if (this.pending.has(record.id)) conflict();
    if (this.stat(record.id)) return;
    if (
      record.ownerId !== (owner?.record.id ?? null) ||
      (owner && this.require(owner).snapshot.record.workspaceId !== record.workspaceId)
    )
      conflict();
    const snapshot = { record: structuredClone(record), generation: randomUUID() };
    freezeJson(snapshot);
    this.sessions.set(record.id, {
      snapshot,
      entries: structuredClone([...entries]),
      uploads: new Map(attachments.map((file) => [file.id, this.uploadBytes(file)])),
    });
    return snapshot;
  }

  rename(session: SessionSnapshot, title: Pick<SessionRecord, 'title' | 'titleSource'>) {
    const stored = this.require(session);
    const { record, generation } = stored.snapshot;
    if (title.titleSource === 'manual' || record.titleSource !== 'manual') {
      stored.snapshot = { record: { ...record, ...title }, generation };
      freezeJson(stored.snapshot);
    }
    return stored.snapshot;
  }

  open(session: SessionSnapshot): SessionReader {
    const stored = this.require(session);
    const count = stored.entries.length;
    let open = true;
    const current = () => {
      if (!open) throw new Error('Session reader is closed');
      return stored;
    };
    return {
      revision: String(count),
      read: () => structuredClone(current().entries.slice(0, count)),
      entry(seq) {
        const entry = current().entries[seq - 1];
        if (!entry || seq > count) throw new Error('Missing stored entry');
        return structuredClone(entry);
      },
      attachmentSize: (id) => current().uploads.get(id)?.length,
      openAttachment(id) {
        const bytes = current().uploads.get(id);
        if (bytes) return { size: bytes.length, body: Readable.from([Buffer.from(bytes)]) };
      },
      readAttachment(id) {
        const value = current().uploads.get(id);
        return value && Buffer.from(value);
      },
      [Symbol.dispose]() {
        open = false;
      },
    };
  }

  openWriter(
    session: SessionSnapshot,
    validate: Parameters<SessionPersistence['openWriter']>[1],
  ): SessionWriter {
    const stored = this.require(session);
    const { id } = session.record;
    if (this.held.has(id)) conflict();
    this.held.add(id);
    let open = true;
    const current = () => {
      if (!open) throw new Error('Session writer is closed');
      return stored;
    };
    const release = () => {
      if (open) this.held.delete(id);
      open = false;
    };
    try {
      validate(structuredClone(stored.entries));
    } catch (error) {
      release();
      throw error;
    }
    return {
      append: (entry) => current().entries.push(structuredClone(entry)),
      storeAttachments: (files) => {
        const uploads = current().uploads;
        for (const file of files) uploads.set(file.id, this.uploadBytes(file));
      },
      [Symbol.dispose]: release,
    };
  }

  async remove(sessions: readonly SessionSnapshot[], forget: Forget) {
    const ids = new Set(sessions.map((session) => this.require(session).snapshot.record.id));
    for (const {
      record: { id, ownerId },
    } of this.list()) {
      if (ids.has(id) ? this.held.has(id) : ownerId && ids.has(ownerId)) conflict();
    }
    for (const id of ids) {
      this.sessions.delete(id);
      this.pending.add(id);
    }
    await this.recover(forget);
  }

  async recover(forget: Forget) {
    const ids = [...this.pending].filter((id) => !this.held.has(id));
    if (!ids.length) return;
    for (const id of ids) this.held.add(id);
    try {
      await forget(ids);
      for (const id of ids) this.pending.delete(id);
    } finally {
      for (const id of ids) this.held.delete(id);
    }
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
