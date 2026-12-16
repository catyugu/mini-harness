import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  openSync,
  readSync,
  writeSync,
  type Stats,
} from 'node:fs';
import { dirname } from 'node:path';
import { logHeader, checkedEntry, digest, sessionLogVersion } from '@mini-harness/sessions/jsonl';
import type { SessionEntry, SessionRecord, SessionWriter } from '@mini-harness/sessions/persistence';
import { syncDirectory } from '@mini-harness/platform/json';

interface RecordAddress {
  offset: number;
  length: number;
}

type FileIdentity = Pick<Stats, 'dev' | 'ino'>;

export interface FileIndex extends FileIdentity {
  readonly createdAt: string;
  addresses: RecordAddress[];
  length: number;
}

function checkFile(handle: number, file: string, identity?: FileIdentity, expectedLength?: number) {
  const descriptor = fstatSync(handle);
  const path = lstatSync(file);
  if (
    !descriptor.isFile() ||
    descriptor.nlink !== 1 ||
    path.isSymbolicLink() ||
    descriptor.dev !== path.dev ||
    descriptor.ino !== path.ino ||
    (identity && (descriptor.dev !== identity.dev || descriptor.ino !== identity.ino))
  )
    throw new Error('Session file outside managed storage or replaced while open');
  if (expectedLength !== undefined && descriptor.size !== expectedLength)
    throw new Error('Session file size changed outside its writer');
  return descriptor;
}

function parseRecord(line: string): SessionEntry {
  let record: Record<string, unknown>;
  try {
    record = JSON.parse(line);
  } catch {
    throw new Error('Corrupt session log record');
  }
  if (!record || typeof record !== 'object') throw new Error('Corrupt session log record');
  const { checksum, ...entry } = record;
  if (checksum !== digest(entry)) throw new Error('Corrupt session log checksum');
  return entry as SessionEntry;
}

const noFollow = constants.O_NOFOLLOW ?? 0;

export function readRecordAt(file: string, index: FileIndex, seq: number) {
  const address = index.addresses[seq - 1];
  if (!address) throw new Error('Missing indexed session record');
  const handle = openSync(file, constants.O_RDONLY | noFollow);
  try {
    if (checkFile(handle, file, index).size < index.length)
      throw new Error('Acknowledged session history is truncated');
    const bytes = Buffer.alloc(address.length);
    for (let offset = 0; offset < bytes.length; ) {
      const read = readSync(handle, bytes, offset, bytes.length - offset, address.offset + offset);
      if (read === 0) throw new Error('Indexed session record is incomplete');
      offset += read;
    }
    const entry = parseRecord(bytes.toString('utf8'));
    if (entry.seq !== seq) throw new Error('Indexed session record has changed');
    return entry;
  } finally {
    closeSync(handle);
  }
}

function readFile(handle: number, file: string, session: SessionRecord, descriptor: Stats) {
  const bytes = Buffer.alloc(descriptor.size);
  for (let offset = 0; offset < bytes.length; ) {
    const count = readSync(handle, bytes, offset, bytes.length - offset, offset);
    if (!count) throw new Error('Session file size changed while reading');
    offset += count;
  }
  checkFile(handle, file, descriptor);
  const end = bytes.lastIndexOf(10) + 1;
  const entries: SessionEntry[] = [];
  const addresses: RecordAddress[] = [];
  if (!bytes.length) return { entries, addresses, end };
  if (!end) throw new Error('Invalid session log header');
  const first = bytes.indexOf(10);
  const header = JSON.parse(bytes.toString('utf8', 0, first));
  if (header?.type === 'session' && header.version !== sessionLogVersion)
    throw new Error('Unsupported session log version');
  if (header?.type !== 'session' || header.id !== session.id || header.createdAt !== session.createdAt)
    throw new Error('Invalid session log header');
  for (let offset = first + 1; offset < end; ) {
    const newline = bytes.indexOf(10, offset);
    entries.push(parseRecord(bytes.toString('utf8', offset, newline)));
    addresses.push({ offset, length: newline - offset });
    offset = newline + 1;
  }
  return { entries, addresses, end };
}

export function readHistory(file: string, session: SessionRecord, index?: FileIndex) {
  const handle = openSync(file, constants.O_RDONLY | noFollow);
  try {
    const descriptor = checkFile(handle, file, index);
    const { entries, addresses, end } = readFile(handle, file, session, descriptor);
    if (index && end < index.length) throw new Error('Acknowledged session history is truncated');
    const { dev, ino } = descriptor;
    return { entries, index: { createdAt: session.createdAt, addresses, length: end, dev, ino } };
  } finally {
    closeSync(handle);
  }
}

export class HistoryFile implements SessionWriter {
  readonly index: FileIndex;
  private readonly handle: number;

  constructor(
    private readonly file: string,
    session: SessionRecord,
    flags: number,
    validate: (entries: readonly SessionEntry[]) => void,
    previous?: FileIndex,
  ) {
    // Windows append handles cannot truncate a torn tail. Use checked explicit write offsets.
    this.handle = openSync(file, flags | constants.O_RDWR | noFollow, 0o600);
    try {
      const descriptor = checkFile(this.handle, file, previous);
      const { dev, ino, size } = descriptor;
      const { entries, addresses, end } = readFile(this.handle, file, session, descriptor);
      if (previous && end < previous.length) throw new Error('Acknowledged session history is truncated');
      validate(entries);
      this.index = { createdAt: session.createdAt, addresses, length: size, dev, ino };
      if (!size) {
        this.write(logHeader(session));
        syncDirectory(dirname(file));
      } else if (end < size) {
        // Only an incomplete last line can be removed, after both layers verify the prefix.
        checkFile(this.handle, file, this.index, size);
        ftruncateSync(this.handle, end);
        fsyncSync(this.handle);
        this.index.length = end;
      } else if (previous && size > previous.length) {
        // A complete append may have reached the file before its acknowledgement failed.
        fsyncSync(this.handle);
      }
    } catch (error) {
      this.close();
      throw error;
    }
  }

  private write(value: unknown) {
    checkFile(this.handle, this.file, this.index, this.index.length);
    const bytes = Buffer.from(JSON.stringify(value) + '\n');
    for (let offset = 0; offset < bytes.length; ) {
      const written = writeSync(
        this.handle,
        bytes,
        offset,
        bytes.length - offset,
        this.index.length + offset,
      );
      if (written <= 0) throw new Error('Session log write made no progress');
      offset += written;
    }
    fsyncSync(this.handle);
    this.index.length += bytes.length;
    return bytes.length - 1;
  }

  append(entry: SessionEntry) {
    const offset = this.index.length;
    const length = this.write(checkedEntry(entry));
    this.index.addresses.push({ offset, length });
  }

  close() {
    closeSync(this.handle);
  }
}
