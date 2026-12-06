import { DomainError } from '@mini-harness/platform/errors';
import { freezeJson } from '@mini-harness/platform/json';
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
import { type SessionCommit, type SessionEntry, type LogRecord, type SessionLogPort } from './log-api.ts';
import { SessionHistory, advancesBranch } from './history.ts';
import { logHeader, checkedEntry, digest } from './jsonl.ts';

export interface LogIndex {
  records: Map<string, Map<string, RecordAddress>>;
  entries: Map<string, RecordAddress>;
}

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
    freezeJson(entry);
    return entry as SessionEntry;
  } finally {
    closeSync(handle);
  }
}

/** Owns the durable session protocol, its writer and record indexes. */
export class SessionLog extends SessionHistory implements SessionLogPort {
  readonly physicalIndex: LogIndex = { records: new Map(), entries: new Map() };
  private handle!: number;
  private header;
  private closed = false;
  private length = 0;

  constructor(
    readonly file: string,
    readonly sessionId: string,
    createdAt = new Date().toISOString(),
    private readonly changed?: (commit: SessionCommit) => void,
    private readonly readOnly = false,
    private readonly writeFailed?: (error: unknown) => void,
  ) {
    super();
    // Windows append handles lack FILE_WRITE_DATA and cannot truncate a torn tail.
    // A single validated writer uses explicit positions at its verified end instead.
    this.header = logHeader({ id: this.sessionId, createdAt });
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
      } else this.loadFile(bytes);
    } catch (error) {
      closeSync(this.handle);
      this.closed = true;
      throw error;
    }
  }

  private loadFile(bytes: Buffer) {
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
      this.loadEntries([entry]);
      this.rememberAddress(entry, offset, newline - offset);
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

  private rememberAddress(entry: SessionEntry, offset: number, length: number) {
    const address = { id: entry.id, offset, length };
    this.physicalIndex.entries.set(entry.id, address);
    if (entry.type === 'plugin-record') {
      const key = entry.namespace;
      const addresses = this.physicalIndex.records.get(key) ?? new Map();
      addresses.set(entry.key ?? entry.id, address);
      this.physicalIndex.records.set(key, addresses);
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

  private persist(event: LogRecord, parentId: string | null, expectedLeafId?: string | null) {
    if (this.closed) throw new Error('Session log is closed');
    if (this.readOnly) throw new Error('Session log is read-only');
    const entry = this.prepare(event, parentId, expectedLeafId);
    const offset = this.length;
    let length: number;
    try {
      length = this.write(checkedEntry(entry));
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
    const previousLeafId = this.leafId;
    this.remember(entry);
    this.rememberAddress(entry, offset, length);
    this.changed?.({ entry, previousLeafId, leafId: this.leafId });
    return entry;
  }

  append(event: LogRecord, expectedLeafId?: string | null) {
    return this.persist(event, this.leafId, expectedLeafId);
  }

  fork(event: LogRecord, parentId: string | null, expectedLeafId: string | null) {
    if (!advancesBranch(event)) throw new Error('Cannot fork with a session-scoped record');
    return this.persist(event, parentId, expectedLeafId);
  }

  serialize() {
    if (this.closed) throw new Error('Session log is closed');
    checkFile(this.handle, this.file, this.length);
    return (
      [
        JSON.stringify(this.header),
        ...this.entries().map((entry) => JSON.stringify(checkedEntry(entry))),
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
