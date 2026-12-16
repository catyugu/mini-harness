import {
  recordIn,
  type LogRecord,
  type PluginEntry,
  type SessionCommit,
  type SessionLogPort,
  type SessionLogReader,
} from './log-api.ts';
import type { Context } from '@mini-harness/cordis';
import type { RecordOwner } from './shared/display-record.ts';
import { DomainError } from '@mini-harness/platform/errors';
import { freezeJson } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform';
import { createHash, randomUUID } from 'node:crypto';
import type { WorkspacePort } from '@mini-harness/workspaces';
import type {
  PluginRecordQuery,
  SessionCreation,
  SessionForkOptions,
  SessionHistoryPosition,
  SessionInitialization,
  SessionRecords,
  SessionResources,
  Sessions,
} from './index.ts';
import { createScopeKey, scopeParentOf, type ScopeKey } from '@mini-harness/scopes';
import type { ScopeAddress } from '@mini-harness/cordis-include/profile';
import type { SessionOrigin, SessionRecord } from './shared/identity.ts';
import { SessionHistory, type HistoryIndex } from './history.ts';
import { SessionLog } from './log.ts';
import { exportHistory } from './jsonl.ts';
import { sha256, type ContentFile } from '@mini-harness/platform/content-address';
import {
  SessionCommitError,
  validateOwnership,
  type AttachmentSource,
  type SessionPersistence,
  type SessionReader,
  type SessionSnapshot,
} from './persistence.ts';

interface SessionView {
  snapshot: SessionSnapshot;
  scope?: ScopeKey;
  projection?: { revision: string; index: HistoryIndex; history?: SessionHistory };
  error?: string;
}

const emptyInitialization: SessionInitialization = { prepare: () => ({ records: [], attachments: [] }) };

export class SessionRegistry implements Sessions {
  private readonly views = new Map<string, SessionView>();
  private failure?: SessionCommitError;
  private readonly deleting = new Set<string>();
  private readonly resources = new Set<SessionResources>();
  private readonly deletions = new Set<Promise<string[]>>();
  private readonly writers = new Map<string, SessionLog>();
  private readonly recent = new Set<string>();
  private closing = false;
  private resourceTransaction = Promise.resolve();

  constructor(
    private readonly ctx: Context,
    private readonly persistence: SessionPersistence,
    private readonly paths: Pick<Paths, 'cwd'>,
    private readonly forgetScopes?: (keys: ScopeAddress[]) => Promise<void>,
    private readonly assertDeletable?: () => void,
  ) {
    const snapshots = this.snapshots();
    const workspaces = this.workspaceService();
    const known = workspaces && new Set(workspaces.list().map(({ id }) => id));
    for (const { record } of snapshots) {
      const view = this.views.get(record.id)!;
      if (record.workspaceId !== null && known && !known.has(record.workspaceId)) {
        // A concurrent workspace removal may have unpublished this generation since list().
        if (this.view(record.id)?.snapshot.generation !== view.snapshot.generation) continue;
        throw new Error('Conversation refers to an unknown workspace');
      }
      try {
        using reader = this.persistence.open(view.snapshot);
        this.load(view, reader);
      } catch (error) {
        if (error instanceof DomainError && error.code === 'conflict') {
          if (this.view(record.id)?.snapshot.generation !== view.snapshot.generation) continue;
          throw error;
        }
        this.fault(record.id, error);
      }
    }
  }

  private accept(snapshot: SessionSnapshot) {
    const { record, generation } = snapshot;
    const view = this.views.get(record.id);
    if (view?.snapshot.generation === generation) {
      view.snapshot = snapshot;
      return view;
    }
    this.release(record.id);
    const fresh: SessionView = { snapshot };
    this.views.set(record.id, fresh);
    return fresh;
  }

  private view(id: string) {
    if (this.failure) return this.views.get(id);
    const snapshot = this.persistence.stat(id);
    if (snapshot) return this.accept(snapshot);
    this.release(id);
    this.views.delete(id);
  }

  private snapshots() {
    if (this.failure) return [...this.views.values()].map((view) => view.snapshot);
    const sessions = this.persistence.list();
    const records = validateOwnership(sessions.map(({ record }) => record));
    for (const snapshot of sessions) this.accept(snapshot);
    for (const id of this.views.keys())
      if (!records.has(id)) {
        this.release(id);
        this.views.delete(id);
      }
    return sessions;
  }

  private load(view: SessionView, reader: SessionReader) {
    const { id } = view.snapshot.record;
    const history = new SessionHistory(id);
    history.loadEntries(reader.read());
    this.recent.delete(id);
    view.projection = { revision: reader.revision, index: history.index };
    return history;
  }

  registerResources(resources: SessionResources) {
    this.resources.add(resources);
    return () => {
      this.resources.delete(resources);
    };
  }

  private busy(id: string) {
    return [...this.resources].some((participant) => participant.busy?.(id));
  }

  private assertWritable() {
    if (this.failure) throw this.failure;
  }

  private rejectMutation(cause: unknown): never {
    if (cause instanceof SessionCommitError) this.failure = cause;
    throw cause;
  }

  private notify(id: string, commit?: SessionCommit) {
    void this.ctx
      .parallel('session/changed', { id, ...(commit === undefined ? {} : { commit }) })
      .catch((error) => this.ctx.logger.error(error));
  }

  list(workspaceId?: string | null) {
    return this.snapshots()
      .filter(({ record }) => workspaceId === undefined || record.workspaceId === workspaceId)
      .map(({ record }) => ({ ...record }));
  }

  get(id: string) {
    const view = this.view(id);
    if (view) return { ...view.snapshot.record };
  }

  private workspaceService(): WorkspacePort | undefined {
    return this.ctx.get('harnessWorkspaces');
  }

  private parent(record: SessionRecord): ScopeAddress | undefined {
    if (record.ownerId) return `session:${record.ownerId}`;
    if (record.workspaceId) return `workspace:${record.workspaceId}`;
  }

  scopeDescriptor(id: string) {
    const view = this.view(id);
    if (!view) return;
    const key = scopeParentOf(this.scopeFor(view))!;
    const parent = this.parent(view.snapshot.record);
    return parent === undefined ? { key } : { key, parent };
  }

  runScope(id: string): ScopeKey | undefined {
    const view = this.view(id);
    if (view) return this.scopeFor(view);
  }

  private scopeFor(view: SessionView): ScopeKey {
    if (!view.scope) {
      const { ownerId, workspaceId } = view.snapshot.record;
      const standing = createScopeKey(() => {
        if (ownerId) return this.runScope(ownerId);
        if (workspaceId) return this.workspaceService()?.scope(workspaceId);
      });
      view.scope = createScopeKey(() => standing);
    }
    return view.scope;
  }

  scope(id: string) {
    const key = this.runScope(id);
    return key && scopeParentOf(key);
  }

  private assertOpen() {
    if (this.closing) throw new DomainError('unavailable', 'Agent service is unavailable during shutdown');
  }

  private available(id: string) {
    this.assertOpen();
    this.assertWritable();
    if (this.deleting.has(id)) throw new DomainError('conflict', 'Conversation is being deleted');
    const view = this.view(id);
    if (!view) throw new DomainError('not_found', 'Conversation not found');
    const { workspaceId } = view.snapshot.record;
    using _workspace = workspaceId ? this.workspaceService()?.retain(workspaceId) : undefined;
    return view.snapshot;
  }

  assertAvailable(id: string) {
    return { ...this.available(id).record };
  }

  /** Stop accepting work; existing writers remain available while runs drain. */
  async close() {
    this.closing = true;
    await Promise.allSettled(this.deletions);
    await this.resourceTransaction;
  }

  dispose() {
    this.closing = true;
    for (const writer of this.writers.values()) writer.close();
    this.writers.clear();
    this.recent.clear();
    this.views.clear();
  }

  private newSession(
    { ownerId = null, title, workspaceId }: SessionCreation,
    origin: SessionOrigin | null,
    id: string = randomUUID(),
  ) {
    this.assertOpen();
    this.assertWritable();
    if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 140))
      throw new DomainError('invalid_input', 'Title must contain 1–140 characters');
    const parent = ownerId === null ? undefined : this.available(ownerId);
    const owner = parent?.record;
    if (owner && workspaceId !== undefined && workspaceId !== owner.workspaceId)
      throw new DomainError('invalid_input', 'Conversation workspace does not match its owner');
    const requestedWorkspace = owner ? owner.workspaceId : workspaceId;
    const targetWorkspace =
      requestedWorkspace === undefined ? (this.workspaceService()?.defaultId ?? null) : requestedWorkspace;
    if (targetWorkspace !== null) {
      const workspaces = this.workspaceService();
      if (!workspaces) throw new DomainError('unavailable', 'Workspace service unavailable');
      const workspace = workspaces.get(targetWorkspace);
      workspaces.resolveRoot(workspace.path, workspace.id);
    }
    const record: SessionRecord = {
      id,
      title: title?.slice(0, 140) || 'New conversation',
      titleSource: title ? 'manual' : 'auto',
      workspaceId: targetWorkspace,
      ownerId,
      origin: origin === null ? null : Object.freeze({ ...origin }),
      createdAt: new Date().toISOString(),
    };
    return { session: Object.freeze(record), owner: parent };
  }

  create(input: SessionCreation = {}) {
    return this.createSnapshot(input, null, emptyInitialization);
  }

  createInitialized(input: SessionCreation, initial: SessionInitialization) {
    return this.createSnapshot(input, null, initial);
  }

  fork(origin: SessionOrigin, { initial = emptyInitialization, ...input }: SessionForkOptions = {}) {
    return this.createSnapshot(input, origin, initial);
  }

  private createSnapshot(
    input: SessionCreation,
    origin: SessionOrigin | null,
    initial: SessionInitialization,
  ) {
    return this.transactResources(async () => {
      await this.recover();
      let id: string | undefined;
      if (initial.key !== undefined) {
        if (typeof initial.key !== 'string' || !initial.key || initial.key.length > 256)
          throw new DomainError('invalid_input', 'Invalid Session initialization key');
        const hash = createHash('sha256').update(initial.key).digest('hex').slice(0, 32);
        id = [
          hash.slice(0, 8),
          hash.slice(8, 12),
          hash.slice(12, 16),
          hash.slice(16, 20),
          hash.slice(20),
        ].join('-');
        if (this.get(id)) return this.assertAvailable(id);
      }
      const source = origin === null ? undefined : this.available(origin.sessionId);
      let creation = input;
      if (source) {
        const { title = `Branch · ${source.record.title}`.slice(0, 140) } = input;
        creation = { ...input, title, workspaceId: source.record.workspaceId };
      }
      const { session, owner } = this.newSession(creation, origin, id);
      const contents = initial.prepare(session);
      const history = new SessionHistory(session.id);
      if (origin !== null) {
        this.inspectLog(origin.sessionId, (log) => {
          if (this.views.get(origin.sessionId)?.snapshot.generation !== source?.generation)
            throw new DomainError('conflict', 'Conversation changed before forking');
          const branch = log.branch(origin.entryId);
          history.loadEntries(structuredClone(branch).map((entry, index) => ({ ...entry, seq: index + 1 })));
          for (const entry of log.entries()) {
            if (
              entry.type === 'plugin-record' &&
              entry.category === 'state' &&
              log.latest(entry.namespace, entry.key!)?.id === entry.id
            ) {
              history.loadEntries([history.prepare(entry, history.leafId)]);
            }
          }
        });
      }
      const records: LogRecord[] = [];
      if (origin === null) {
        const options = new Map(Object.entries(input.options ?? {}));
        this.ctx.emit('session/initialize', session, records, options);
        if (options.size)
          throw new DomainError(
            'invalid_input',
            'Unknown session options: ' + [...options.keys()].join(', '),
          );
      }
      for (const event of [...records, ...contents.records]) {
        if (event.type !== 'plugin-record' || event.category === undefined)
          throw new DomainError('invalid_input', 'Snapshot initialization requires a session record');
        history.loadEntries([history.prepare(event, history.leafId)]);
      }
      const uploads = new Map<string, AttachmentSource>(contents.attachments.map((file) => [file.id, file]));
      for (const id of history.index.attachments) {
        if (uploads.has(id)) continue;
        if (!source) throw new Error('Missing original: ' + id);
        uploads.set(id, { id, from: source });
      }

      let saved: SessionSnapshot | undefined;
      try {
        using _workspace = session.workspaceId
          ? this.workspaceService()!.retain(session.workspaceId)
          : undefined;
        saved = this.persistence.create({
          record: session,
          owner,
          entries: history.entries(),
          attachments: [...uploads.values()],
        });
      } catch (cause) {
        if (cause instanceof DomainError) this.rejectMutation(cause);
        throw new DomainError('unavailable', 'Could not persist the conversation snapshot', { cause });
      }
      if (!saved) return this.assertAvailable(session.id);
      this.accept(saved);
      this.membership(session.id);
      return { ...saved.record };
    });
  }

  private membership(id: string) {
    void this.ctx.parallel('session/membership-changed', id).catch((error) => this.ctx.logger.error(error));
    this.notify(id);
  }

  rename(id: string, title: string, source: SessionRecord['titleSource'] = 'manual') {
    const session = this.available(id);
    if (source === 'auto') title = title.slice(0, 72);
    try {
      const updated = this.persistence.rename(session, { title, titleSource: source });
      this.accept(updated);
      this.notify(id);
      return { ...updated.record };
    } catch (cause) {
      return this.rejectMutation(cause);
    }
  }

  storeAttachments(id: string, files: readonly ContentFile[]) {
    this.assertAvailable(id);
    if (files.length) this.writer(id).storeAttachments(files);
  }

  private inspectAttachment<T>(id: string, contentId: string, read: (reader: SessionReader) => T) {
    const session = this.available(id);
    if (!this.indexed(id, (index) => index.attachments.has(contentId))) return;
    using reader = this.persistence.open(session);
    return read(reader);
  }

  attachmentSize(id: string, contentId: string) {
    return this.inspectAttachment(id, contentId, (reader) => reader.attachmentSize(contentId));
  }

  openAttachment(id: string, contentId: string) {
    return this.inspectAttachment(id, contentId, (reader) => reader.openAttachment(contentId));
  }

  private attachmentBytes(session: SessionSnapshot, id: string) {
    using reader = this.persistence.open(session);
    return this.verifyAttachment(id, reader.readAttachment(id));
  }

  private verifyAttachment(id: string, bytes: Buffer | undefined) {
    if (bytes && sha256(bytes) !== id)
      throw new DomainError('unavailable', 'Stored attachment content does not match its identity: ' + id);
    return bytes;
  }

  localAttachmentDirectory(id: string) {
    using reader = this.persistence.open(this.available(id));
    return reader.localAttachmentDirectory;
  }

  readAttachment(id: string, contentId: string) {
    const bytes = this.inspectAttachment(id, contentId, (reader) => reader.readAttachment(contentId));
    return this.verifyAttachment(contentId, bytes);
  }

  logError(id: string) {
    return this.view(id)?.error;
  }

  diagnostics() {
    this.snapshots();
    return [...this.views].flatMap(([id, { error }]) => (error ? [{ id, message: error }] : []));
  }

  private fault(id: string, error: unknown) {
    this.release(id);
    const view = this.views.get(id);
    if (!view) return;
    delete view.projection;
    const detail = error instanceof Error ? error.message : String(error);
    if (view.error === detail) return;
    view.error = detail;
    console.error('Conversation log ' + id, error);
    void this.ctx.parallel('session/log-fault', id).catch((error) => this.ctx.logger.error(error));
    this.notify(id);
  }

  private accessHistory<T>(id: string, access: () => T): T {
    try {
      return access();
    } catch (error) {
      if (error instanceof DomainError && error.code === 'conflict') throw error;
      this.fault(id, error);
      throw new DomainError('unavailable', 'Conversation log is unavailable. See session diagnostics.', {
        cause: error,
      });
    }
  }

  /** Full replay and indexed lookups share one generation and revision check. */
  private history<T>(
    id: string,
    read: (history: SessionHistory) => T,
    indexed?: (index: HistoryIndex, reader: SessionReader) => T,
  ) {
    const writer = this.writers.get(id);
    if (writer) return read(writer);
    const view = this.view(id);
    if (!view) return;
    if (view.error)
      throw new DomainError('unavailable', 'Conversation log is unavailable. See session diagnostics.');
    return this.accessHistory(id, () => {
      using reader = this.persistence.open(view.snapshot);
      const cached = view.projection?.revision === reader.revision ? view.projection : undefined;
      if (indexed && cached && !cached.history) return indexed(cached.index, reader);
      const history = cached?.history ?? this.load(view, reader);
      if (!indexed) {
        view.projection!.history = history;
        this.recent.delete(id);
        this.recent.add(id);
        if (this.recent.size > 32) {
          const oldest = this.recent.values().next().value!;
          this.recent.delete(oldest);
          const projection = this.views.get(oldest)?.projection;
          if (projection) delete projection.history;
        }
      }
      return read(history);
    });
  }

  private indexed<T>(
    id: string,
    read: (index: HistoryIndex, entry: (entryId: string) => ReturnType<SessionHistory['entry']>) => T,
  ) {
    return this.history(
      id,
      (history) => read(history.index, (key) => history.entry(key)),
      (index, reader) =>
        read(index, (key) => {
          const seq = index.entries.get(key)?.seq;
          if (seq === undefined) return;
          const entry = reader.entry(seq);
          if (entry.id !== key || entry.seq !== seq) throw new Error('Indexed session record has changed');
          freezeJson(entry);
          return entry;
        }),
    );
  }

  historyPosition(id: string): SessionHistoryPosition | undefined {
    return this.indexed(id, (index) => index.position);
  }

  entry(id: string, entryId: string) {
    return this.indexed(id, (_, entry) => entry(entryId));
  }

  pluginRecords<Data>(id: string, namespace: string, query?: PluginRecordQuery): PluginEntry<Data>[] {
    return (
      this.indexed(id, (index, read) => {
        const addresses = index.records.get(namespace);
        if (!addresses) return [];
        const candidates =
          query && 'key' in query
            ? [addresses.get(query.key)].filter((entryId) => entryId !== undefined)
            : Array.from(addresses).flatMap(([key, entryId]) =>
                !query?.keyPrefix || key.startsWith(query.keyPrefix) ? [entryId] : [],
              );
        const limit = query && 'limit' in query ? query.limit : undefined;
        const after = query && 'after' in query ? (query.after ?? 0) : 0;
        const ordered = candidates
          .filter((entryId) => index.entries.get(entryId)!.seq > after)
          .sort((left, right) => index.entries.get(left)!.seq - index.entries.get(right)!.seq);
        const selected = ordered.slice(limit === undefined ? 0 : Math.max(0, ordered.length - limit));
        return selected.map((entryId) => {
          const entry = recordIn<Data>(read(entryId), namespace);
          if (!entry) throw new Error('Invalid indexed plugin record');
          return entry;
        });
      }) ?? []
    );
  }

  log(id: string): SessionLogPort {
    return this.writer(id);
  }

  private writer(id: string): SessionLog {
    const existing = this.writers.get(id);
    if (existing) return existing;
    const record = this.available(id);
    const view = this.views.get(id)!;
    if (view.error && this.busy(id))
      throw new DomainError('unavailable', 'The conversation must finish before reopening its log');
    const log = this.accessHistory(
      id,
      () =>
        new SessionLog(
          record,
          this.persistence,
          (commit) => this.notify(id, commit),
          (error) => this.fault(id, error),
          (record) => this.ctx.bail('session/display-group', id, record),
        ),
    );
    this.recent.delete(id);
    delete view.projection;
    if (view.error) {
      delete view.error;
      this.notify(id);
    }
    this.writers.set(id, log);
    for (const key of this.writers.keys()) {
      if (this.writers.size <= 32) break;
      if (key !== id && !this.busy(key)) this.release(key);
    }
    return log;
  }

  private release(id: string) {
    this.recent.delete(id);
    this.writers.get(id)?.close();
    this.writers.delete(id);
  }

  inspectLog<T>(id: string, read: (log: SessionLogReader) => T): T {
    const history = this.history(id, (value) => value);
    if (!history) throw new DomainError('not_found', 'Conversation not found');
    return read(history);
  }

  records<Data = unknown>(id: string, owner: RecordOwner): SessionRecords<Data> {
    this.assertAvailable(id);
    const namespace = 'plugin:' + owner.instanceId;
    return {
      list: () =>
        this.inspectLog(id, (log) =>
          log.branch().flatMap((entry) => {
            const record = recordIn<Data>(entry, namespace);
            return record ? [{ id: record.id, timestamp: record.timestamp, data: record.data }] : [];
          }),
        ),
      append: async (data, display) => {
        this.assertAvailable(id);
        return this.log(id).append({
          type: 'plugin-record',
          namespace,
          data,
          ...(display ? { displays: [{ ...display, owner }] } : {}),
        }).id;
      },
    };
  }

  workspacePath(id: string) {
    const item = this.get(id);
    if (!item) throw new DomainError('not_found', 'Conversation not found');
    if (item.workspaceId === null) return;
    const workspaces = this.workspaceService();
    if (!workspaces) throw new DomainError('unavailable', 'Conversation workspace is unavailable');
    const workspace = workspaces.get(item.workspaceId);
    return workspaces.resolveRoot(workspace.path, workspace.id);
  }

  workingDirectory(id: string) {
    return this.workspacePath(id) ?? this.paths.cwd;
  }

  ancestors(id: string) {
    const records: SessionRecord[] = [];
    let record = this.get(id);
    if (!record) throw new DomainError('not_found', 'Conversation not found');
    while (record.ownerId !== null) {
      record = this.get(record.ownerId);
      if (!record) throw new DomainError('conflict', 'Conversation ancestry changed during lookup');
      records.push(record);
    }
    return records;
  }

  private ownedTree(ids: string[]) {
    const records = new Map<string, SessionSnapshot>();
    const children = new Map<string, string[]>();
    for (const session of this.snapshots()) {
      const { record } = session;
      records.set(record.id, session);
      if (!record.ownerId) continue;
      const siblings = children.get(record.ownerId) ?? [];
      siblings.push(record.id);
      children.set(record.ownerId, siblings);
    }
    if (!Array.isArray(ids) || ids.some((id) => !records.has(id)))
      throw new DomainError('invalid_input', 'Unknown conversation');
    const selected = new Set(ids);
    for (const id of selected) for (const child of children.get(id) ?? []) selected.add(child);
    return [...selected].map((id) => records.get(id)!);
  }

  descendants(ids: string[]) {
    return this.ownedTree(ids).map(({ record }) => record.id);
  }

  modifiedAt(record: SessionRecord) {
    if (this.views.get(record.id)?.error) return record.createdAt;
    const latest = this.indexed(record.id, (index) => index.modifiedAt);
    return latest && latest > record.createdAt ? latest : record.createdAt;
  }

  export(ids: string[]) {
    return this.ownedTree(ids).map((session) => {
      const { record } = session;
      const { id } = record;
      if (this.available(id).generation !== session.generation)
        throw new DomainError('conflict', 'Conversation changed during export');
      if (this.busy(id))
        throw new DomainError('invalid_input', 'Stop active conversations before exporting them');
      if (this.views.get(id)?.error)
        throw new DomainError('unavailable', 'Conversation log is unavailable. See session diagnostics.');
      const history = this.accessHistory(id, () => {
        using reader = this.persistence.open(session);
        const history = new SessionHistory(id);
        history.loadEntries(reader.read());
        return history;
      });
      const attachments: Record<string, string> = {};
      for (const contentId of history.index.attachments) {
        const bytes = this.attachmentBytes(session, contentId);
        if (!bytes) throw new Error('Missing uploaded attachment: ' + contentId);
        attachments[contentId] = bytes.toString('base64');
      }
      return { ...record, log: exportHistory(record, history.entries()), attachments };
    });
  }

  async delete(ids: string[]) {
    this.assertOpen();
    this.assertWritable();
    return this.remove(this.ownedTree(ids));
  }

  removeWorkspaceSessions(workspaceId: string) {
    this.assertOpen();
    this.assertWritable();
    return this.remove(this.snapshots().filter(({ record }) => record.workspaceId === workspaceId));
  }

  private remove(records: readonly SessionSnapshot[]) {
    this.assertDeletable?.();
    const operation = this.drainAndRemove(records).finally(() => this.deletions.delete(operation));
    this.deletions.add(operation);
    return operation;
  }

  private async drainAndRemove(records: readonly SessionSnapshot[]) {
    const ids = records.map(({ record }) => record.id);
    if (ids.some((id) => this.deleting.has(id)))
      throw new DomainError('conflict', 'Conversation is being deleted');
    for (const id of ids) this.deleting.add(id);
    try {
      Object.freeze(ids);
      const settled = await Promise.allSettled(
        [...this.resources].map(async (participant) => participant.drain(ids)),
      );
      const errors = settled.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
      if (errors.length) throw new AggregateError(errors, 'Session resources could not be drained');
      await this.transactResources(async () => {
        await this.recover();
        for (const id of ids) this.release(id);
        await this.persistence.remove(records, async (removed) => {
          for (const id of removed) this.views.delete(id);
          try {
            await this.forget(removed);
          } finally {
            for (const id of removed) this.membership(id);
          }
        });
      });
      return ids;
    } catch (cause) {
      return this.rejectMutation(cause);
    } finally {
      for (const id of ids) this.deleting.delete(id);
    }
  }

  private transactResources<T>(operation: () => Promise<T>) {
    const result = this.resourceTransaction.then(operation);
    this.resourceTransaction = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  recoverCleanup() {
    return this.transactResources(() => this.recover());
  }

  private async forget(ids: readonly string[]) {
    await this.forgetScopes?.(ids.map<ScopeAddress>((id) => `session:${id}`));
  }

  private async recover() {
    this.assertWritable();
    try {
      await this.persistence.recover((ids) => this.forget(ids));
    } catch (cause) {
      this.rejectMutation(cause);
    }
  }
}
