import { DomainError } from '@mini-harness/platform/errors';
import { freezeJson } from '@mini-harness/platform/json';
import { pluginIdPattern, isScopeAddress } from '@mini-harness/cordis-include/profile';
import { randomBytes } from 'node:crypto';
import { sha256Pattern } from '@mini-harness/platform/content-address';
import { displayContent } from './projection.ts';
import {
  entryIdPattern,
  recordIn,
  type LogRecord,
  type SessionEntry,
  type SessionLogReader,
  type StoredData,
} from './log-api.ts';

export class HistoryIndex {
  readonly records = new Map<string, Map<string, string>>();
  readonly entries = new Map<string, Pick<SessionEntry, 'seq' | 'parentId'>>();
  readonly attachments = new Set<string>();
  modifiedAt?: string;
  leafId: string | null = null;

  get sequence() {
    return this.entries.size;
  }

  *ancestors() {
    for (let id = this.leafId; id !== null; id = this.entries.get(id)!.parentId) yield id;
  }

  hasRecords(namespace: string) {
    return this.records.has(namespace);
  }
}

export class SessionHistory implements SessionLogReader {
  readonly index = new HistoryIndex();
  private readonly records: SessionEntry[] = [];
  private readonly branchHeads = new Set<string>();

  constructor(readonly sessionId: string) {}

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
      this.index.leafId = entry.parentId;
    } else if (isHistoryNode(entry)) {
      if (entry.parentId !== null) this.branchHeads.delete(entry.parentId);
      this.branchHeads.add(entry.id);
      this.index.leafId = entry.id;
    }
    if (entry.type === 'plugin-record') {
      let records = this.index.records.get(entry.namespace);
      if (!records) this.index.records.set(entry.namespace, (records = new Map()));
      records.set(entry.key ?? entry.id, entry.id);
      for (const id of entry.attachments ?? []) this.index.attachments.add(id);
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
  for (const display of event.displays ?? []) {
    if (!display || typeof display !== 'object') throw new Error('Invalid record presentation');
    const { owner } = display;
    if (
      !owner ||
      typeof owner.pluginId !== 'string' ||
      !pluginIdPattern.test(owner.pluginId) ||
      typeof owner.instanceId !== 'string' ||
      !ownsRecord(owner.pluginId, owner.instanceId) ||
      (display.id !== undefined && (typeof display.id !== 'string' || !display.id.trim())) ||
      typeof display.kind !== 'string' ||
      !display.kind.trim() ||
      typeof display.title !== 'string' ||
      !display.title.trim() ||
      display.title.length > 140 ||
      (display.source !== undefined &&
        (!Array.isArray(display.source) || !display.source.length || Object.hasOwn(display, 'content')))
    )
      throw new Error('Invalid record presentation');
    displayContent(event, display);
  }
  switch (event.type) {
    case 'plugin-record': {
      if (typeof event.namespace !== 'string' || !event.namespace.trim())
        throw new Error('Invalid record namespace');
      if (
        event.category !== undefined &&
        ((event.category !== 'state' && event.category !== 'execution') ||
          (event.category === 'state' && event.displays?.length))
      )
        throw new Error('Invalid plugin record category');
      if (event.category === 'state' && !event.key) throw new Error('Session state requires a key');
      if (
        event.attachments !== undefined &&
        (!Array.isArray(event.attachments) ||
          event.attachments.some((id) => typeof id !== 'string' || !sha256Pattern.test(id)))
      )
        throw new Error('Invalid record attachment references');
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

function ownsRecord(pluginId: string, instanceId: string) {
  if (instanceId === pluginId) return true;
  const slash = instanceId.indexOf('/');
  return slash > 0 && isScopeAddress(instanceId.slice(0, slash)) && instanceId.slice(slash + 1) === pluginId;
}

export function isHistoryNode(entry: LogRecord) {
  return entry.type === 'plugin-record' && entry.category === undefined;
}
