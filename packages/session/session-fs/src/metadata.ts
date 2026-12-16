import { randomUUID } from 'node:crypto';
import { sha256 } from '@mini-harness/platform/content-address';
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { freezeJson, syncDirectory, writeJson, writeAtomic } from '@mini-harness/platform/json';
import { requirePrivateDirectory } from '@mini-harness/platform/local-secret';
import { DomainError } from '@mini-harness/platform/errors';
import {
  SessionCommitError,
  sessionIdPattern,
  validateOwnership,
  validateSession,
  type SessionRecord,
  type SessionSnapshot,
} from '@mini-harness/sessions/persistence';

export type Identity = Pick<SessionRecord, 'id' | 'workspaceId'>;
interface Header extends SessionSnapshot {
  readonly order: number;
}

function directory(parent: string, name: string) {
  const path = join(parent, name);
  if (mkdirSync(path, { recursive: true, mode: 0o700 })) syncDirectory(parent);
  requirePrivateDirectory(path);
  return path;
}

function regular(file: string) {
  const info = lstatSync(file, { bigint: true, throwIfNoEntry: false });
  if (info && (!info.isFile() || info.nlink !== 1n)) throw new Error('Invalid conversation metadata path');
  return info;
}

function checkIdentity(item: Identity) {
  if (
    !item ||
    typeof item.id !== 'string' ||
    !sessionIdPattern.test(item.id) ||
    (item.workspaceId !== null &&
      (typeof item.workspaceId !== 'string' || !/^[a-f0-9]{32}$/.test(item.workspaceId)))
  )
    throw new Error('Invalid stored conversation identity');
}

function journal(items: readonly Identity[]) {
  if (!Array.isArray(items)) throw new Error('Invalid session cleanup journal');
  const entries = new Map<string, Identity>();
  for (const item of items) {
    checkIdentity(item);
    if (entries.has(item.id)) throw new Error('Invalid session cleanup journal');
    entries.set(item.id, item);
  }
  return entries;
}

function readHeader(file: string, id: string): Header {
  const header: Header = JSON.parse(readFileSync(file, 'utf8'));
  if (
    !header ||
    !Number.isFinite(header.order) ||
    typeof header.generation !== 'string' ||
    !header.generation ||
    header.record?.id !== id
  )
    throw new Error('Invalid conversation metadata');
  validateSession(header.record);
  checkIdentity(header.record);
  freezeJson(header);
  return header;
}

function commit(file: string, write: () => void, source?: string) {
  try {
    write();
    syncDirectory(dirname(file));
    if (source) syncDirectory(source);
  } catch (cause) {
    throw new SessionCommitError(cause);
  }
}

const legacyName = 'sessions.json';

/** Called only under offline admission. The legacy name blocks normal readers until all headers are durable. */
export function offlineUpgrade(home: string) {
  const legacy = join(home, legacyName);
  if (!regular(legacy)) return;
  return () => {
    const backup = legacy + '.v3.bak';
    if (regular(backup)) throw new Error('Existing session backup; refusing to overwrite it');
    const source = readFileSync(legacy);
    const fingerprint = sha256(source);
    const old: { version: number; sessions: SessionRecord[]; pendingCleanup?: Identity[] } = JSON.parse(
      source.toString('utf8'),
    );
    if (old?.version !== 3) throw new Error('Unsupported conversation catalog version');
    if (!Array.isArray(old.sessions)) throw new Error('Invalid conversation index');
    const pending = journal(old.pendingCleanup === undefined ? [] : old.pendingCleanup);
    validateOwnership(old.sessions);
    for (const record of old.sessions) {
      checkIdentity(record);
      if (pending.has(record.id)) throw new Error('Invalid session cleanup journal');
    }
    const ids = [...pending.keys(), ...old.sessions.map(({ id }) => id)];
    if (new Set(ids.map((id) => id.toLowerCase())).size !== ids.length)
      throw new Error('Ambiguous conversation file identity');
    const root = directory(home, 'sessions');
    const active = join(root, 'records');
    if (lstatSync(active, { throwIfNoEntry: false })) {
      // A previous run may have installed the complete directory before archiving v3.
      requirePrivateDirectory(active);
      const proof = join(active, '.import');
      if (!regular(proof) || readFileSync(proof, 'utf8') !== fingerprint)
        throw new Error('Existing session records cannot be replaced');
    } else {
      const stage = directory(root, '.importing');
      const names = new Set(old.sessions.map(({ id }) => id + '.json'));
      for (const name of readdirSync(stage)) {
        if (!names.has(name) && name !== '.cleanup' && name !== '.import' && !name.endsWith('.tmp'))
          throw new Error('Unexpected staged session records');
      }
      old.sessions.forEach((record, order) =>
        writeJson(join(stage, record.id + '.json'), { record, generation: randomUUID(), order }),
      );
      if (pending.size) writeJson(join(stage, '.cleanup'), [...pending.values()]);
      else if (regular(join(stage, '.cleanup'))) throw new Error('Unexpected staged cleanup journal');
      writeAtomic(join(stage, '.import'), fingerprint);
      syncDirectory(stage);
      renameSync(stage, active);
    }
    syncDirectory(root);
    renameSync(legacy, backup);
    syncDirectory(home);
    unlinkSync(join(active, '.import'));
    syncDirectory(active);
  };
}

/** The membership gate protects visibility, never log replay, scope cleanup or a wait for another lease. */
export class SessionDirectory {
  readonly root: string;
  readonly gate: string;
  readonly staging: string;
  private readonly records: string;
  private readonly cleanup: string;
  private readonly cache = new Map<string, { revision: string; header: Header }>();

  constructor(home: string) {
    if (regular(join(home, legacyName)))
      throw new Error('Start the CLI once with all instances stopped to import session metadata');
    this.root = directory(home, 'sessions');
    this.records = directory(this.root, 'records');
    this.staging = directory(this.root, '.creating');
    this.gate = join(this.root, '.membership.lock');
    this.cleanup = join(this.records, '.cleanup');
  }

  pending() {
    if (!regular(this.cleanup)) return new Map<string, Identity>();
    return journal(JSON.parse(readFileSync(this.cleanup, 'utf8')));
  }

  publishRemoval(pending: Map<string, Identity>) {
    commit(this.cleanup, () => {
      if (pending.size) writeJson(this.cleanup, [...pending.values()]);
      else unlinkSync(this.cleanup);
    });
  }

  private file(id: string) {
    if (!sessionIdPattern.test(id)) throw new Error('Invalid conversation ID');
    return join(this.records, id + '.json');
  }

  get(id: string, pending = this.pending()) {
    if (!sessionIdPattern.test(id) || pending.has(id)) return;
    const file = this.file(id);
    const stat = regular(file);
    if (!stat) {
      this.cache.delete(id);
      return;
    }
    const revision = [stat.ino, stat.ctimeNs, stat.size].join(':');
    const cached = this.cache.get(id);
    if (revision === cached?.revision) return cached.header;
    const header = readHeader(file, id);
    this.cache.set(id, { revision, header });
    return header;
  }

  list(pending = this.pending()) {
    const headers: Header[] = [];
    for (const name of readdirSync(this.records)) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      if (pending.has(id)) continue;
      const header = this.get(id, pending);
      if (!header) throw new Error('Invalid conversation metadata path');
      headers.push(header);
    }
    if (this.cache.size > headers.length) {
      const live = new Set(headers.map(({ record }) => record.id));
      for (const id of this.cache.keys()) if (!live.has(id)) this.cache.delete(id);
    }
    return headers.sort((a, b) => a.order - b.order);
  }

  require({ record, generation }: SessionSnapshot) {
    const header = this.get(record.id);
    if (!header || header.generation !== generation)
      throw new DomainError('conflict', 'Conversation changed before the operation');
    return header;
  }

  stage(record: SessionRecord) {
    validateSession(record);
    checkIdentity(record);
    const file = join(this.staging, record.id + '.json');
    if (regular(file)) throw new DomainError('conflict', 'Conversation initialization is in progress');
    const header = { record, generation: randomUUID(), order: performance.timeOrigin + performance.now() };
    writeJson(file, header);
    syncDirectory(this.staging);
    return header;
  }

  staged(id: string) {
    const file = join(this.staging, id + '.json');
    if (regular(file)) return readHeader(file, id).record;
  }

  discard(id: string) {
    unlinkSync(join(this.staging, id + '.json'));
    syncDirectory(this.staging);
  }

  publish({ record }: SessionSnapshot, owner: SessionSnapshot | undefined) {
    if (
      record.ownerId !== (owner?.record.id ?? null) ||
      (owner && this.require(owner).record.workspaceId !== record.workspaceId)
    )
      throw new DomainError('conflict', 'Conversation owner changed before publication');
    const file = this.file(record.id);
    commit(file, () => renameSync(join(this.staging, record.id + '.json'), file), this.staging);
  }

  rename(session: SessionSnapshot, title: Pick<SessionRecord, 'title' | 'titleSource'>) {
    const current = this.require(session);
    if (title.titleSource === 'auto' && current.record.titleSource === 'manual') return current;
    const record = { ...current.record, title: title.title, titleSource: title.titleSource };
    const next = { ...current, record };
    const file = this.file(record.id);
    commit(file, () => writeJson(file, next));
    this.cache.delete(record.id);
    return next;
  }

  syncRemovals() {
    syncDirectory(this.records);
  }

  discardHeader(id: string) {
    const file = this.file(id);
    if (regular(file)) unlinkSync(file);
    this.cache.delete(id);
  }
}
