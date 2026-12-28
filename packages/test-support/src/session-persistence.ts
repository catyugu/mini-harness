import type { Plugin } from '@mini-harness/cordis';
import { DomainError } from '@mini-harness/operation-error';
import { randomUUID } from 'node:crypto';
import { freezeJson } from '@mini-harness/immutable-json';
import {
  validateSession,
  type SessionPersistence,
  type SessionSnapshot,
  type SessionReader,
  type SessionWriter,
  type SessionSnapshotInput,
} from '@mini-harness/session-store';
import type { SessionRecord } from '@mini-harness/session-data';
import type { SessionEntry } from '@mini-harness/session-log';

interface Stored {
  snapshot: SessionSnapshot;
  entries: SessionEntry[];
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
    return new Map(Array.from(this.sessions, ([id, { snapshot }]) => [id, snapshot]));
  }

  private require({ record, generation }: SessionSnapshot) {
    const stored = this.sessions.get(record.id);
    if (stored?.snapshot.generation !== generation) conflict();
    return stored;
  }

  async create({ record, entries, owner, source }: SessionSnapshotInput) {
    validateSession(record);
    if (this.pending.has(record.id)) conflict();
    if (this.stat(record.id)) return;
    if (
      record.ownerId !== (owner?.record.id ?? null) ||
      (owner && this.require(owner).snapshot.record.workspaceId !== record.workspaceId)
    )
      conflict();
    if (source) this.require(source);
    const snapshot = { record: structuredClone(record), generation: randomUUID() };
    freezeJson(snapshot);
    this.sessions.set(record.id, {
      snapshot,
      entries: structuredClone([...entries]),
    });
    return snapshot;
  }

  rename(session: SessionSnapshot, title: Pick<SessionRecord, 'title' | 'titleSource'>) {
    const stored = this.require(session);
    const { record, generation } = stored.snapshot;
    if (title.titleSource === 'manual' || record.titleSource !== 'manual') {
      const next = { ...record, ...title };
      validateSession(next);
      stored.snapshot = { record: next, generation };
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
      [Symbol.dispose]: release,
    };
  }

  async remove(sessions: readonly SessionSnapshot[], forget: Forget) {
    const ids = new Set(sessions.map((session) => this.require(session).snapshot.record.id));
    for (const {
      record: { id, ownerId },
    } of this.list().values()) {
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

export const memorySessionPersistence: Plugin.Object = {
  provide: ['harnessSessionPersistence'],
  apply(ctx) {
    ctx.provide('harnessSessionPersistence', new MemorySessionPersistence());
  },
};
