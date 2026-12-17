import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DomainError } from '@mini-harness/platform/errors';
import { freezeJson, syncDirectory, writeJson } from '@mini-harness/platform/json';
import { tryLease, withLease } from '@mini-harness/platform/lease';
import {
  SessionCommitError,
  sessionIdPattern,
  validateOwnership,
  type SessionRecord,
  type SessionSnapshot,
} from '@mini-harness/sessions/persistence';

export type Identity = Pick<SessionRecord, 'id' | 'workspaceId'>;
interface Catalog {
  version: 3;
  sessions: (SessionRecord & { generation?: string })[];
  pendingCleanup?: Identity[];
  authority?: string;
}

function decode({ version, sessions, pendingCleanup = [], authority }: Catalog) {
  if (version !== 3) throw new Error('Unsupported conversation catalog version');
  if (authority !== undefined && !sessionIdPattern.test(authority))
    throw new Error('Invalid history authority');
  if (!Array.isArray(sessions)) throw new Error('Invalid conversation index');
  validateOwnership(sessions);
  const published = new Map<string, SessionSnapshot>();
  for (const { generation, ...record } of sessions) {
    if (generation !== undefined && (typeof generation !== 'string' || !generation))
      throw new Error('Invalid conversation generation');
    // Pre-generation v3 rows need a stable identity across processes, not an eager rewrite.
    const snapshot = { record, generation: generation ?? 'v3:' + record.createdAt };
    freezeJson(snapshot);
    published.set(record.id, snapshot);
  }
  const unpublished = new Map<string, Identity>();
  if (!Array.isArray(pendingCleanup)) throw new Error('Invalid session cleanup journal');
  for (const item of pendingCleanup) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !sessionIdPattern.test(item.id) ||
      (item.workspaceId !== null &&
        (typeof item.workspaceId !== 'string' || !/^[a-f0-9]{32}$/.test(item.workspaceId))) ||
      published.has(item.id) ||
      unpublished.has(item.id)
    )
      throw new Error('Invalid session cleanup journal');
    unpublished.set(item.id, item);
  }
  const ids = [...published.keys(), ...unpublished.keys()];
  if (new Set(ids.map((id) => id.toLowerCase())).size !== ids.length)
    throw new Error('Ambiguous conversation file identity');
  return { published, unpublished, authority };
}

export type State = ReturnType<typeof decode>;

export function current({ published }: State, { record, generation }: SessionSnapshot) {
  const stored = published.get(record.id);
  if (!stored || stored.generation !== generation)
    throw new DomainError('conflict', 'Conversation changed before the operation');
  return stored;
}

/** One v3 file owns publication order and all resources awaiting publication or reclamation. */
export class SessionDirectory {
  private readonly file: string;
  private cached?: { revision: string; state: State };

  constructor(private readonly home: string) {
    this.file = join(home, 'sessions.json');
    if (
      ['records', '.creating', '.importing'].some((name) =>
        lstatSync(join(home, 'sessions', name), { throwIfNoEntry: false }),
      )
    )
      throw new Error(
        'Experimental session layout detected. Stop all instances, back up the entire Home and export from a copy with the matching build. See docs/session-log.md.',
      );
  }

  private load() {
    const stat = lstatSync(this.file, { bigint: true, throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1n)) throw new Error('Invalid conversation catalog path');
    const revision = stat ? [stat.ino, stat.ctimeNs, stat.size].join(':') : '';
    if (this.cached?.revision !== revision) {
      const state = decode(stat ? JSON.parse(readFileSync(this.file, 'utf8')) : { version: 3, sessions: [] });
      this.cached = { revision, state };
    }
    return this.cached.state;
  }

  read<T>(inspect: (state: State) => T): T {
    return withLease(this.file + '.lock', () => inspect(this.load()), 'shared');
  }

  establishAuthority() {
    return withLease(this.file + '.lock', () => {
      const current = this.load();
      if (current.authority) return current.authority;
      if (
        lstatSync(this.file, { throwIfNoEntry: false }) ||
        lstatSync(join(this.home, 'sessions'), { throwIfNoEntry: false })
      )
        return;
      const authority = randomUUID();
      this.save({ ...current, authority });
      return authority;
    });
  }

  inspectOffline<T>(authority: string, inspect: (state: State) => T): T {
    using lease = tryLease(this.file + '.lock');
    if (!lease) throw new DomainError('conflict', 'Conversation storage is active');
    const state = this.load();
    if (state.authority !== authority) throw new Error('Native history authority is missing or changed');
    return inspect(state);
  }

  private save({ published, unpublished, authority }: State) {
    const next: Catalog = {
      version: 3,
      sessions: [...published.values()].map(({ record, generation }) => ({ ...record, generation })),
      ...(authority === undefined ? {} : { authority }),
    };
    if (unpublished.size) next.pendingCleanup = [...unpublished.values()];
    try {
      writeJson(this.file, next);
      delete this.cached;
      syncDirectory(this.home);
    } catch (cause) {
      throw new SessionCommitError(cause);
    }
  }

  /** Mutate a private draft; returning undefined leaves the current catalog untouched. */
  update<T>(change: (state: State) => T): T {
    return withLease(this.file + '.lock', () => {
      const { published, unpublished, authority } = this.load();
      const next = { published: new Map(published), unpublished: new Map(unpublished), authority };
      const result = change(next);
      if (result !== undefined) this.save(next);
      return result;
    });
  }
}
