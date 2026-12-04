import { DomainError } from '@mini-harness/platform/errors';
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { isThinkingLevel } from '@mini-harness/llm/vocabulary';
import { pluginIdPattern, isScopeAddress } from '@mini-harness/plugin-api/selection';
import { validateNativeMessage } from '@mini-harness/llm/api';
import { recordIn, type SessionEntry, type SessionEvent, type SessionLogPort } from './log-api.ts';
import { displayContent } from './projection.ts';

export interface LogIndex {
  records: Map<string, Map<string, RecordAddress>>;
  messages: Map<string, RecordAddress>;
}

interface LogHeader {
  type: 'session';
  version: 1;
  id: string;
  createdAt: string;
}
export const entryId = /^[a-f0-9]{8,64}$/i;
export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export interface RecordAddress {
  id: string;
  offset: number;
  length: number;
}

function checkFile(handle: number, file: string, expectedLength?: number) {
  const descriptor = fstatSync(handle),
    path = lstatSync(file);
  if (
    !descriptor.isFile() ||
    descriptor.nlink !== 1 ||
    path.isSymbolicLink() ||
    descriptor.dev !== path.dev ||
    descriptor.ino !== path.ino
  )
    throw new Error('Session file outside managed storage or replaced while open');
  if (expectedLength !== undefined && descriptor.size !== expectedLength)
    throw new Error('Session file size changed outside its writer');
}

function parseRecord(line: string) {
  let record: Record<string, unknown>;
  try {
    record = JSON.parse(line);
  } catch {
    throw new Error('Corrupt session log record');
  }
  const { checksum, ...entry } = record;
  if (checksum !== digest(entry)) throw new Error('Corrupt session log checksum');
  return entry;
}

export function readRecordAt(file: string, address: RecordAddress): SessionEntry {
  const handle = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    checkFile(handle, file);
    const bytes = Buffer.alloc(address.length);
    for (let offset = 0; offset < bytes.length; ) {
      const read = readSync(handle, bytes, offset, bytes.length - offset, address.offset + offset);
      if (read === 0) throw new Error('Indexed session record is incomplete');
      offset += read;
    }
    const entry = parseRecord(bytes.toString('utf8'));
    if (entry.id !== address.id) throw new Error('Indexed session record has changed');
    return entry as SessionEntry;
  } finally {
    closeSync(handle);
  }
}

/** Owns the durable session protocol, its writer and record indexes. */
export class SessionLog implements SessionLogPort {
  readonly index: LogIndex = { records: new Map(), messages: new Map() };
  private handle!: number;
  private readonly records: SessionEntry[] = [];
  private readonly byId = new Map<string, SessionEntry>();
  private currentLeafId: string | null = null;
  private header!: LogHeader;
  private closed = false;
  private length = 0;

  constructor(
    readonly file: string,
    readonly sessionId: string,
    createdAt = new Date().toISOString(),
    private readonly changed?: (entry: SessionEntry) => void,
    private readonly readOnly = false,
    private readonly writeFailed?: (error: unknown) => void,
  ) {
    // Windows append handles lack FILE_WRITE_DATA and cannot truncate a torn tail.
    // A single validated writer uses explicit positions at its verified end instead.
    this.header = { type: 'session', version: 1, id: this.sessionId, createdAt };
    const flags = this.readOnly ? constants.O_RDONLY : constants.O_RDWR | constants.O_CREAT;
    this.handle = openSync(this.file, flags | (constants.O_NOFOLLOW ?? 0), 0o600);
    try {
      checkFile(this.handle, this.file);
      const bytes = readFileSync(this.handle);
      this.length = bytes.length;
      checkFile(this.handle, this.file, this.length);
      if (!bytes.length && !this.readOnly) {
        this.write(this.header);
        syncDirectory(dirname(this.file));
      } else this.load(bytes);
    } catch (error) {
      closeSync(this.handle);
      this.closed = true;
      throw error;
    }
  }

  private load(bytes: Buffer) {
    const end = bytes.lastIndexOf(10) + 1;
    if (!end) throw new Error('Invalid session log header');
    const first = bytes.indexOf(10);
    const header = JSON.parse(bytes.toString('utf8', 0, first));
    if (
      header?.type !== 'session' ||
      header.version !== 1 ||
      header.id !== this.sessionId ||
      typeof header.createdAt !== 'string'
    )
      throw new Error('Invalid session log header');
    this.header = header;
    for (let offset = first + 1; offset < end; ) {
      const newline = bytes.indexOf(10, offset);
      const entry = parseRecord(bytes.toString('utf8', offset, newline)) as SessionEntry;
      this.validateEntry(entry);
      this.remember(entry, offset, newline - offset);
      offset = newline + 1;
    }
    // An incomplete, unacknowledged final write can be discarded; complete corrupt records cannot.
    if (!this.readOnly && end < bytes.length) {
      checkFile(this.handle, this.file, bytes.length);
      ftruncateSync(this.handle, end);
      fsyncSync(this.handle);
      this.length = end;
    }
  }

  private validateEntry(entry: SessionEntry) {
    if (
      entry.version !== 1 ||
      entry.seq !== this.records.length + 1 ||
      !entryId.test(entry.id) ||
      this.byId.has(entry.id) ||
      (entry.parentId !== null && !this.byId.has(entry.parentId)) ||
      typeof entry.timestamp !== 'string' ||
      !Number.isFinite(Date.parse(entry.timestamp))
    )
      throw new Error('Invalid session log sequence or ancestry');
    validateEvent(entry);
  }

  private remember(entry: SessionEntry, offset: number, length: number) {
    this.records.push(entry);
    this.byId.set(entry.id, entry);
    if (advancesBranch(entry)) this.currentLeafId = entry.id;
    const address = { id: entry.id, offset, length };
    if (entry.type === 'message') this.index.messages.set(entry.id, address);
    if (entry.type === 'plugin-record') {
      const key = entry.namespace;
      const addresses = this.index.records.get(key) ?? new Map();
      addresses.set(entry.key ?? entry.id, address);
      this.index.records.set(key, addresses);
    }
  }

  private write(value: unknown) {
    checkFile(this.handle, this.file, this.length);
    const bytes = Buffer.from(JSON.stringify(value) + '\n');
    for (let offset = 0; offset < bytes.length; ) {
      const written = writeSync(this.handle, bytes, offset, bytes.length - offset, this.length + offset);
      if (written <= 0) throw new Error('Session log write made no progress');
      offset += written;
    }
    fsyncSync(this.handle);
    this.length += bytes.length;
    return bytes.length - 1;
  }

  get leafId() {
    return this.currentLeafId;
  }

  entries(after = 0) {
    return structuredClone(this.records.slice(after));
  }

  private branchEntries(leafId: string | null = this.leafId) {
    if (leafId !== null && !this.byId.has(leafId)) throw new Error('Unknown session branch');
    const entries: SessionEntry[] = [];
    for (
      let entry = leafId && this.byId.get(leafId);
      entry;
      entry = entry.parentId && this.byId.get(entry.parentId)
    )
      entries.push(entry);
    return entries.reverse();
  }

  branch(leafId: string | null = this.leafId) {
    return structuredClone(this.branchEntries(leafId));
  }

  private persist(event: SessionEvent, parentId: string | null, expectedLeafId?: string | null) {
    if (this.closed) throw new Error('Session log is closed');
    if (this.readOnly) throw new Error('Session log is read-only');
    if (expectedLeafId !== undefined && expectedLeafId !== this.leafId)
      throw new DomainError('conflict', 'Conversation changed; refresh before editing');
    const value = JSON.parse(JSON.stringify(event)) as SessionEvent;
    const entry = {
      ...value,
      version: 1,
      seq: this.records.length + 1,
      id: randomBytes(16).toString('hex'),
      parentId,
      timestamp: new Date().toISOString(),
    } as SessionEntry;
    this.validateEntry(entry);
    const offset = this.length;
    let length: number;
    try {
      length = this.write({ ...entry, checksum: digest(entry) });
    } catch (error) {
      // The disk may contain a partial record. Prevent a later append from masking the damage.
      try {
        this.close();
      } finally {
        this.writeFailed?.(error);
      }
      if (!this.writeFailed) throw error;
      throw new DomainError('unavailable', 'Could not write conversation log. See session diagnostics.', {
        cause: error,
      });
    }
    this.remember(entry, offset, length);
    this.changed?.(entry);
    return structuredClone(entry);
  }

  append(event: SessionEvent, expectedLeafId?: string | null) {
    return this.persist(event, this.leafId, expectedLeafId);
  }

  revise(
    event: Extract<SessionEvent, { type: 'message' }>,
    parentId: string | null,
    expectedLeafId: string | null,
  ) {
    return this.persist(event, parentId, expectedLeafId);
  }

  entry(id: string) {
    return structuredClone(this.byId.get(id));
  }

  latest(namespace: string, key: string) {
    const address = this.index.records.get(namespace)?.get(key);
    if (address) return recordIn(this.entry(address.id), namespace);
  }

  serialize() {
    if (this.closed) throw new Error('Session log is closed');
    checkFile(this.handle, this.file, this.length);
    return (
      [
        JSON.stringify(this.header),
        ...this.records.map((entry) => JSON.stringify({ ...entry, checksum: digest(entry) })),
      ].join('\n') + '\n'
    );
  }

  close() {
    if (!this.closed) {
      this.closed = true;
      closeSync(this.handle);
    }
  }
}

export function syncDirectory(path: string) {
  if (process.platform === 'win32') return;
  const handle = openSync(path, constants.O_RDONLY);
  try {
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
}

function validateEvent(event: SessionEvent) {
  if (event.displays !== undefined && !Array.isArray(event.displays))
    throw new Error('Invalid record presentations');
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
    case 'message':
      validateNativeMessage(event.message);
      if (event.selection) {
        const { model, thinkingLevel } = event.selection;
        if (
          event.message.role !== 'user' ||
          typeof model?.provider !== 'string' ||
          typeof model.id !== 'string' ||
          (thinkingLevel !== undefined && !isThinkingLevel(thinkingLevel))
        )
          throw new Error('Invalid user model selection');
      }
      return;
    case 'plugin-record': {
      if (typeof event.namespace !== 'string' || !event.namespace.trim())
        throw new Error('Invalid record namespace');
      if (event.scope !== undefined && (event.scope !== 'session' || event.displays?.length))
        throw new Error('Invalid plugin record scope');
      if (
        event.attachments !== undefined &&
        (!Array.isArray(event.attachments) ||
          event.attachments.some((id) => typeof id !== 'string' || !entryId.test(id)))
      )
        throw new Error('Invalid record attachment references');
      if (event.key !== undefined && (typeof event.key !== 'string' || !event.key))
        throw new Error('Invalid plugin record key');
      return;
    }
    case 'branch':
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

export function advancesBranch(entry: SessionEvent) {
  return entry.type !== 'plugin-record' || entry.scope !== 'session';
}
