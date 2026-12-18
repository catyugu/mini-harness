import { DomainError } from '@mini-harness/operation-error';
import { freezeJson } from '@mini-harness/immutable-json';
import { randomBytes } from 'node:crypto';
import { validateRecordPresentation } from '@mini-harness/session-record-view';
import {
  entryIdPattern,
  recordIn,
  type LogRecord,
  type SessionEntry,
  type SessionLogReader,
  type SessionHistoryPosition,
  type StoredData,
} from '@mini-harness/session-log';

import type { SessionRecord } from '@mini-harness/session-data';

export class HistoryIndex {
  private readonly selected = new Set<string>();
  readonly records = new Map<string, Map<string, string>>();
  readonly entries = new Map<string, Pick<SessionEntry, 'seq' | 'parentId'>>();
  constructor(readonly createdAt: string) {}
  modifiedAt?: string;
  leafId: string | null = null;

  private *ancestors(leafId: string | null) {
    for (let id = leafId; id !== null; id = this.entries.get(id)!.parentId) yield id;
  }

  select(leafId: string | null) {
    if (leafId === this.leafId) return;
    if (leafId !== null && this.entries.get(leafId)!.parentId === this.leafId) this.selected.add(leafId);
    else {
      this.selected.clear();
      for (const id of this.ancestors(leafId)) this.selected.add(id);
    }
    this.leafId = leafId;
  }

  readonly position: SessionHistoryPosition = (() => {
    const index = this;
    return Object.freeze({
      get modifiedAt() {
        const { modifiedAt, createdAt } = index;
        return modifiedAt && modifiedAt > createdAt ? modifiedAt : createdAt;
      },
      get sequence() {
        return index.entries.size;
      },
      get leafId() {
        return index.leafId;
      },
      branchMembership(leafId = index.leafId) {
        let historical: Set<string> | undefined;
        return (id: string | null) =>
          id === null ||
          (leafId === index.leafId
            ? index.selected.has(id)
            : (historical ??= new Set(index.ancestors(leafId))).has(id));
      },
      branchAnchor(sequence: number, leafId = index.leafId) {
        for (const id of index.ancestors(leafId)) if (index.entries.get(id)!.seq <= sequence) return id;
        return null;
      },
      hasRecords: (namespace: string) => index.records.has(namespace),
    });
  })();
}

export class SessionHistory implements SessionLogReader {
  readonly index: HistoryIndex;
  readonly sessionId: string;
  private readonly records: SessionEntry[] = [];
  private readonly branchHeads = new Set<string>();

  constructor({ id, createdAt }: SessionRecord) {
    this.sessionId = id;
    this.index = new HistoryIndex(createdAt);
  }

  get position() {
    return this.index.position;
  }

  get leafId() {
    return this.index.leafId;
  }

  entries(after = 0) {
    return this.records.slice(after);
  }

  entry(id: string) {
    const address = this.index.entries.get(id);
    return address && this.records[address.seq - 1];
  }

  latest(namespace: string, key: string) {
    const id = this.index.records.get(namespace)?.get(key);
    if (id !== undefined) return recordIn(this.entry(id), namespace);
  }

  branch(leafId: string | null = this.leafId) {
    this.assertAnchor(leafId);
    const entries: SessionEntry[] = [];
    for (
      let entry = leafId && this.entry(leafId);
      entry;
      entry = entry.parentId && this.entry(entry.parentId)
    )
      entries.push(entry);
    return entries.reverse();
  }

  heads() {
    return [...this.branchHeads];
  }

  protected assertAnchor(id: string | null) {
    if (!this.hasAnchor(id)) throw new DomainError('invalid_input', 'Unknown session branch');
  }

  private hasAnchor(id: string | null) {
    if (id === null) return true;
    const entry = this.entry(id);
    return entry !== undefined && isHistoryNode(entry);
  }

  protected assertLeaf(expectedLeafId?: string | null) {
    if (expectedLeafId !== undefined && expectedLeafId !== this.leafId)
      throw new DomainError('conflict', 'Conversation changed; refresh before editing or selecting history');
  }

  prepare(event: LogRecord, parentId: string | null, expectedLeafId?: string | null) {
    this.assertLeaf(expectedLeafId);
    this.assertAnchor(parentId);
    const value = JSON.parse(JSON.stringify(event)) as LogRecord;
    const entry = {
      ...value,
      seq: this.records.length + 1,
      id: randomBytes(16).toString('hex'),
      parentId,
      timestamp: new Date().toISOString(),
    } as SessionEntry;
    this.validate(entry);
    freezeJson(entry);
    return entry;
  }

  private validate(entry: SessionEntry) {
    if (
      !entry ||
      entry.seq !== this.records.length + 1 ||
      typeof entry.id !== 'string' ||
      !entryIdPattern.test(entry.id) ||
      this.index.entries.has(entry.id) ||
      !this.hasAnchor(entry.parentId) ||
      typeof entry.timestamp !== 'string' ||
      !Number.isFinite(Date.parse(entry.timestamp))
    )
      throw new Error('Invalid session log sequence or ancestry');
    validateEvent(entry);
  }

  loadEntries(entries: readonly SessionEntry[]) {
    for (const entry of entries) {
      this.validate(entry);
      freezeJson(entry);
      this.remember(entry);
    }
  }

  protected remember(entry: SessionEntry) {
    this.records.push(entry);
    this.index.entries.set(entry.id, { seq: entry.seq, parentId: entry.parentId });
    this.index.modifiedAt = entry.timestamp;
    if (entry.type === 'branch-selection') {
      this.index.select(entry.parentId);
    } else if (isHistoryNode(entry)) {
      if (entry.parentId !== null) this.branchHeads.delete(entry.parentId);
      this.branchHeads.add(entry.id);
      this.index.select(entry.id);
    }
    if (entry.type === 'plugin-record') {
      let records = this.index.records.get(entry.namespace);
      if (!records) this.index.records.set(entry.namespace, (records = new Map()));
      records.set(entry.key ?? entry.id, entry.id);
    }
  }
}

function validateEvent(event: StoredData<LogRecord>) {
  if (event.displays !== undefined && !Array.isArray(event.displays))
    throw new Error('Invalid record presentations');
  if (
    event.displayGroup !== undefined &&
    (!event.displays?.length || typeof event.displayGroup !== 'string' || !event.displayGroup.trim())
  )
    throw new Error('Invalid record display group');
  for (const display of event.displays ?? []) validateRecordPresentation(event, display);
  switch (event.type) {
    case 'plugin-record': {
      if (typeof event.namespace !== 'string' || !event.namespace.trim())
        throw new Error('Invalid record namespace');
      if (
        event.category !== undefined &&
        ((event.category !== 'state' && event.category !== 'execution') || event.displays?.length)
      )
        throw new Error('Invalid plugin record category');
      if (event.category === 'state' && !event.key) throw new Error('Session state requires a key');
      if (event.key !== undefined && (typeof event.key !== 'string' || !event.key))
        throw new Error('Invalid plugin record key');
      return;
    }
    case 'branch-selection':
      if (event.displays !== undefined) throw new Error('Invalid branch selection');
      return;
    default:
      throw new Error('Unknown session event');
  }
}

export function isHistoryNode(entry: LogRecord) {
  return entry.type === 'plugin-record' && entry.category === undefined;
}
