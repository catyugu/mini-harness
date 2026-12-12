import {
  recordIn,
  type LogRecord,
  type PluginEntry,
  type SessionCommit,
  type SessionLogPort,
  type SessionLogReader,
} from './log-api.ts';
import type { Context } from '@catyugu/mini-harness/cordis';
import { DomainError } from '@mini-harness/platform/errors';
import { freezeJson } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import {
  attachmentDirectory,
  readAttachmentFile,
  storeAttachments,
  deleteAttachments,
} from './attachments.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { WorkspacePort } from '@mini-harness/workspaces/api';
import type {
  PluginRecordQuery,
  RecordOwner,
  SessionCreation,
  SessionForkOptions,
  SessionHistoryPosition,
  SessionInitialization,
  SessionRecords,
  SessionResources,
  Sessions,
} from './records.ts';
import { createScopeKey, scopeParentOf, type ScopeKey } from '@mini-harness/plugin-api/scopes';
import type { ScopeAddress } from '@mini-harness/plugin-api/configuration';
import type { SessionOrigin, SessionRecord } from './shared/identity.ts';
import { SessionHistory, type HistoryIndex } from './history.ts';
import { SessionLog } from './log.ts';
import { validateCatalog } from './catalog.ts';
import { exportHistory } from './jsonl.ts';
import { sha256, type HashedBytes } from '@mini-harness/platform/content-address';
import type { SessionCatalog, SessionIdentity, SessionPersistence } from './persistence.ts';

const emptyInitialization: SessionInitialization = { records: [], attachments: [] };

export class SessionRegistry implements Sessions {
  private state: SessionCatalog;
  private catalogFailure?: DomainError;
  private readonly deleting = new Set<string>();
  private readonly resources = new Set<SessionResources>();
  private readonly deletions = new Set<Promise<string[]>>();
  private readonly histories = new Map<string, SessionHistory>();
  private readonly runtimeScopes = new Map<string, ScopeKey>();
  private readonly indexes = new Map<string, HistoryIndex>();
  private readonly logErrors = new Map<string, string>();
  private closing = false;
  private resourceTransaction = Promise.resolve();

  constructor(
    private readonly ctx: Context,
    private readonly persistence: SessionPersistence,
    private readonly paths: Pick<Paths, 'home' | 'cwd'>,
    private readonly forgetScopes?: (keys: ScopeAddress[]) => Promise<void>,
    private readonly assertDeletable?: () => void,
  ) {
    this.state = persistence.loadCatalog();
    validateCatalog(this.state, this.workspaceService());
    for (const record of this.state.sessions) {
      Object.freeze(record.origin);
      const history = new SessionHistory(record.id);
      try {
        persistence.recoverHistory(record, (entries) => history.loadEntries(entries));
        this.indexes.set(record.id, history.index);
      } catch (error) {
        this.fault(record.id, error);
      }
    }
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

  private assertCatalogValid() {
    if (this.catalogFailure) throw this.catalogFailure;
  }

  private commit(state: SessionCatalog) {
    this.assertCatalogValid();
    try {
      this.persistence.commitCatalog(state);
    } catch (cause) {
      const error = new DomainError(
        'unavailable',
        'Could not commit the conversation catalog. Restart the Profile to reload it.',
        { cause },
      );
      this.catalogFailure = error;
      throw error;
    }
    this.state = state;
  }

  private notify(id: string, commit?: SessionCommit) {
    void this.ctx
      .parallel('session/changed', { id, ...(commit === undefined ? {} : { commit }) })
      .catch((error) => this.ctx.logger.error(error));
  }

  list(workspaceId?: string | null) {
    return this.state.sessions
      .filter((entry) => workspaceId === undefined || entry.workspaceId === workspaceId)
      .map((entry) => ({ ...entry }));
  }

  get(id: string) {
    const entry = this.state.sessions.find((entry) => entry.id === id);
    return entry && { ...entry };
  }

  private workspaceService(): WorkspacePort | undefined {
    return this.ctx.get('harnessWorkspaces');
  }

  private parent(record: SessionRecord): ScopeAddress | undefined {
    if (record.ownerId) return `session:${record.ownerId}`;
    if (record.workspaceId) return `workspace:${record.workspaceId}`;
  }

  scopeDescriptor(id: string) {
    const record = this.get(id);
    const key = this.scope(id);
    if (record && key) {
      const parent = this.parent(record);
      return parent === undefined ? { key } : { key, parent };
    }
  }

  runScope(id: string): ScopeKey | undefined {
    const record = this.get(id);
    if (!record) return;
    let key = this.runtimeScopes.get(id);
    if (!key) {
      const { ownerId, workspaceId } = record;
      const standing = createScopeKey(() => {
        if (ownerId) return this.runScope(ownerId);
        if (workspaceId) return this.workspaceService()?.scope(workspaceId);
      });
      this.runtimeScopes.set(id, (key = createScopeKey(() => standing)));
    }
    return key;
  }

  scope(id: string) {
    const key = this.runScope(id);
    return key && scopeParentOf(key);
  }

  private assertOpen() {
    if (this.closing) throw new DomainError('unavailable', 'Agent service is unavailable during shutdown');
  }

  assertAvailable(id: string) {
    this.assertOpen();
    this.assertCatalogValid();
    if (this.deleting.has(id)) throw new DomainError('conflict', 'Conversation is being deleted');
    const record = this.get(id);
    if (!record) throw new DomainError('not_found', 'Conversation not found');
    if (record.workspaceId) this.workspaceService()?.assertAvailable(record.workspaceId);
    return record;
  }

  /** Stop accepting work; existing writers remain available while runs drain. */
  async close() {
    this.closing = true;
    await Promise.allSettled(this.deletions);
    await this.resourceTransaction;
  }

  dispose() {
    this.closing = true;
    for (const history of this.histories.values()) if (history instanceof SessionLog) history.close();
    this.histories.clear();
  }

  private newSession(
    { ownerId = null, title, workspaceId }: SessionCreation,
    origin: SessionOrigin | null,
    id: string = randomUUID(),
  ): SessionRecord {
    this.assertOpen();
    this.assertCatalogValid();
    if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 140))
      throw new DomainError('invalid_input', 'Title must contain 1–140 characters');
    const owner = ownerId === null ? undefined : this.assertAvailable(ownerId);
    if (owner && workspaceId !== undefined && workspaceId !== owner.workspaceId)
      throw new DomainError('invalid_input', 'Conversation workspace does not match its owner');
    const requestedWorkspace = owner ? owner.workspaceId : workspaceId;
    const targetWorkspace =
      requestedWorkspace === undefined ? (this.workspaceService()?.defaultId ?? null) : requestedWorkspace;
    if (targetWorkspace !== null) {
      const workspaces = this.workspaceService();
      if (!workspaces) throw new DomainError('unavailable', 'Workspace service unavailable');
      if (!owner) workspaces.assertAvailable(targetWorkspace);
      const workspace = workspaces.get(targetWorkspace);
      workspaces.resolveRoot(workspace.path, workspace.id);
    }
    return {
      id,
      title: title?.slice(0, 140) || 'New conversation',
      titleSource: title ? 'manual' : 'auto',
      workspaceId: targetWorkspace,
      ownerId,
      origin: origin === null ? null : Object.freeze({ ...origin }),
      createdAt: new Date().toISOString(),
    };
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
      await this.cleanResources();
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
      const source = origin === null ? undefined : this.assertAvailable(origin.sessionId);
      let creation = input;
      if (source) {
        const { title = `Branch · ${source.title}`.slice(0, 140) } = input;
        creation = { ...input, title, workspaceId: source.workspaceId };
      }
      const session = Object.freeze(this.newSession(creation, origin, id));
      initial.validate?.(session);
      const history = new SessionHistory(session.id);
      if (origin !== null) {
        this.inspectLog(origin.sessionId, (log) => {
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
      for (const event of [...records, ...initial.records]) {
        if (event.type !== 'plugin-record' || event.category === undefined)
          throw new DomainError('invalid_input', 'Snapshot initialization requires a session record');
        history.loadEntries([history.prepare(event, history.leafId)]);
      }
      const uploads = new Map<string, HashedBytes>();
      for (const file of initial.attachments) {
        this.assertAttachmentIdentity(file);
        uploads.set(file.id, file);
      }

      if (!history.entries().length && !uploads.size) return this.publish(session, history);
      const identity = { id: session.id, workspaceId: session.workspaceId };
      this.commit({ ...this.state, pendingCleanup: [identity] });
      try {
        for (const id of history.index.attachments) {
          if (uploads.has(id)) continue;
          const bytes = source && this.attachmentBytes(source, id);
          if (!bytes) throw new Error('Missing uploaded attachment: ' + id);
          uploads.set(id, { id, bytes });
        }
        this.writeSnapshot(session, history, [...uploads.values()]);
      } catch (cause) {
        // The destination was never published, so it has no bound Profile scope to forget.
        this.removePending([identity]);
        throw new DomainError('unavailable', 'Could not persist the conversation snapshot', { cause });
      }
      return this.publish(session, history);
    });
  }

  private writeSnapshot(session: SessionRecord, history: SessionHistory, attachments: HashedBytes[]) {
    const writer = this.persistence.openWriter(session, (entries) => {
      if (entries.length) throw new Error('Snapshot destination already has history');
    });
    try {
      for (const entry of history.entries()) writer.append(entry);
      if (attachments.length) storeAttachments(this.paths.home, session.id, attachments);
    } finally {
      writer.close();
    }
  }

  private publish(session: SessionRecord, history: SessionHistory) {
    const state = { ...this.state, sessions: [...this.state.sessions, session] };
    delete state.pendingCleanup;
    this.commit(state);
    this.indexes.set(session.id, history.index);
    void this.ctx
      .parallel('session/membership-changed', session.id)
      .catch((error) => this.ctx.logger.error(error));
    this.notify(session.id);
    return { ...session };
  }

  private replace(item: SessionRecord, patch: Pick<SessionRecord, 'title' | 'titleSource'>) {
    const { id } = item;
    const updated = { ...item, ...patch };
    this.commit({
      ...this.state,
      sessions: this.state.sessions.map((entry) => (entry.id === id ? updated : entry)),
    });
    this.notify(id);
    return { ...updated };
  }

  rename(id: string, title: string, source: SessionRecord['titleSource'] = 'manual') {
    const record = this.assertAvailable(id);
    if (source === 'auto' && record.titleSource === 'manual') return record;
    return this.replace(record, {
      title: source === 'auto' ? title.slice(0, 72) : title,
      titleSource: source,
    });
  }

  storeAttachments(id: string, files: readonly HashedBytes[]) {
    const record = this.assertAvailable(id);
    for (const file of files) this.assertAttachmentIdentity(file);
    if (files.length) storeAttachments(this.paths.home, record.id, files);
  }

  attachmentDirectory(id: string) {
    this.assertAvailable(id);
    return attachmentDirectory(this.paths.home, id);
  }

  private assertAttachmentIdentity({ id, bytes }: HashedBytes) {
    if (sha256(bytes) !== id) throw new DomainError('invalid_input', 'Invalid attachment content identity');
  }

  private attachmentBytes(record: SessionRecord, id: string) {
    const directory = attachmentDirectory(this.paths.home, record.id);
    const bytes = directory ? readAttachmentFile(directory, id) : undefined;
    if (bytes && sha256(bytes) !== id)
      throw new DomainError('unavailable', 'Stored attachment content does not match its identity: ' + id);
    return bytes;
  }

  readAttachment(id: string, contentId: string) {
    const record = this.assertAvailable(id);
    this.assertLogReadable(id);
    if (this.indexes.get(id)?.attachments.has(contentId)) return this.attachmentBytes(record, contentId);
  }

  logError(id: string) {
    return this.logErrors.get(id);
  }

  diagnostics() {
    return [...this.logErrors].map(([id, message]) => ({ id, message }));
  }

  private fault(id: string, error: unknown) {
    this.histories.delete(id);
    const detail = error instanceof Error ? error.message : String(error);
    if (this.logErrors.get(id) === detail) return;
    this.logErrors.set(id, detail);
    console.error('Conversation log ' + id, error);
    void this.ctx.parallel('session/log-fault', id).catch((error) => this.ctx.logger.error(error));
    this.notify(id);
  }

  private accessHistory<T>(id: string, access: () => T): T {
    try {
      return access();
    } catch (error) {
      this.fault(id, error);
      throw new DomainError('unavailable', 'Conversation log is unavailable. See session diagnostics.', {
        cause: error,
      });
    }
  }

  private readHistory(record: SessionRecord) {
    return this.accessHistory(record.id, () => {
      const history = new SessionHistory(record.id);
      history.loadEntries(this.persistence.readHistory(record));
      return history;
    });
  }

  private assertLogReadable(id: string) {
    if (this.logErrors.has(id))
      throw new DomainError('unavailable', 'Conversation log is unavailable. See session diagnostics.');
  }

  private readEntry(id: string, entryId: string, index: HistoryIndex) {
    const log = this.histories.get(id);
    if (log) return log.entry(entryId);
    const seq = index.entries.get(entryId)?.seq;
    if (seq === undefined) return;
    const record = this.get(id)!;
    return this.accessHistory(id, () => {
      const entry = this.persistence.readEntry(record, seq);
      if (entry.id !== entryId || entry.seq !== seq) throw new Error('Indexed session record has changed');
      freezeJson(entry);
      return entry;
    });
  }

  historyPosition(id: string): SessionHistoryPosition | undefined {
    this.assertLogReadable(id);
    return this.indexes.get(id);
  }

  entry(id: string, entryId: string) {
    this.assertLogReadable(id);
    const index = this.indexes.get(id);
    if (index) return this.readEntry(id, entryId, index);
  }

  pluginRecords<Data>(id: string, namespace: string, query?: PluginRecordQuery): PluginEntry<Data>[] {
    this.assertLogReadable(id);
    const index = this.indexes.get(id);
    const addresses = index?.records.get(namespace);
    if (!index || !addresses) return [];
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
      const entry = recordIn<Data>(this.readEntry(id, entryId, index), namespace);
      if (!entry) throw new Error('Invalid indexed plugin record');
      return entry;
    });
  }

  log(id: string): SessionLogPort {
    const existing = this.histories.get(id);
    if (existing instanceof SessionLog) return this.rememberHistory(id, existing);
    const record = this.assertAvailable(id);
    if (this.logErrors.has(id) && this.busy(id))
      throw new DomainError('unavailable', 'The conversation must finish before reopening its log');
    const log = this.accessHistory(
      id,
      () =>
        new SessionLog(
          record,
          this.persistence,
          (commit) => this.notify(id, commit),
          (error) => {
            this.histories.delete(id);
            this.indexes.delete(id);
            this.fault(id, error);
          },
          (record) => this.ctx.bail('session/display-group', id, record),
        ),
    );
    this.indexes.set(id, log.index);
    if (this.logErrors.delete(id)) this.notify(id);
    return this.rememberHistory(id, log);
  }

  private rememberHistory<History extends SessionHistory>(id: string, history: History): History {
    this.histories.delete(id);
    this.histories.set(id, history);
    for (const [key, candidate] of this.histories) {
      if (this.histories.size <= 32) break;
      if (key === id || this.busy(key)) continue;
      if (candidate instanceof SessionLog) candidate.close();
      this.histories.delete(key);
    }
    return history;
  }

  inspectLog<T>(id: string, read: (log: SessionLogReader) => T): T {
    this.assertLogReadable(id);
    const history = this.histories.get(id) ?? this.readHistory(this.assertAvailable(id));
    return read(this.rememberHistory(id, history));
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
      record = this.get(record.ownerId)!;
      records.push(record);
    }
    return records;
  }

  descendants(ids: string[]) {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !this.get(id)))
      throw new DomainError('invalid_input', 'Unknown conversation');
    const children = new Map<string | null, string[]>();
    for (const { id, ownerId } of this.state.sessions) {
      const siblings = children.get(ownerId) ?? [];
      siblings.push(id);
      children.set(ownerId, siblings);
    }
    const selected = new Set(ids);
    for (const id of selected) for (const child of children.get(id) ?? []) selected.add(child);
    return [...selected];
  }

  modifiedAt(record: SessionRecord) {
    const latest = this.indexes.get(record.id)?.modifiedAt;
    return latest && latest > record.createdAt ? latest : record.createdAt;
  }

  export(ids: string[]) {
    return this.descendants(ids).map((id) => {
      const record = this.assertAvailable(id);
      if (this.busy(id))
        throw new DomainError('invalid_input', 'Stop active conversations before exporting them');
      this.assertLogReadable(id);
      const history = this.readHistory(record);
      const attachments: Record<string, string> = {};
      for (const contentId of history.index.attachments) {
        const bytes = this.attachmentBytes(record, contentId);
        if (!bytes) throw new Error('Missing uploaded attachment: ' + contentId);
        attachments[contentId] = bytes.toString('base64');
      }
      return { ...record, log: exportHistory(record, history.entries()), attachments };
    });
  }

  delete(ids: string[]) {
    this.assertOpen();
    return this.deleteOwnedTree(ids);
  }

  /** Workspace removal has already reserved its catalog entry. */
  removeWorkspaceSessions(workspaceId: string) {
    this.assertOpen();
    return this.deleteOwnedTree(this.list(workspaceId).map(({ id }) => id));
  }

  private deleteOwnedTree(ids: string[]) {
    this.assertDeletable?.();
    const operation = this.deleteTree(ids).finally(() => this.deletions.delete(operation));
    this.deletions.add(operation);
    return operation;
  }

  private async deleteTree(ids: string[]) {
    this.assertCatalogValid();
    const all = this.descendants(ids);
    if (all.some((id) => this.deleting.has(id)))
      throw new DomainError('conflict', 'Conversation is being deleted');
    for (const id of all) this.deleting.add(id);
    try {
      Object.freeze(all);
      const settled = await Promise.allSettled(
        [...this.resources].map(async (participant) => participant.drain(all)),
      );
      const errors = settled.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
      if (errors.length) throw new AggregateError(errors, 'Session resources could not be drained');
      await this.transactResources(() => this.deleteRecords(all));
      return all;
    } finally {
      for (const id of all) this.deleting.delete(id);
    }
  }

  private async deleteRecords(all: string[]) {
    await this.cleanResources();
    if (!all.length) return;
    this.assertCatalogValid();
    const chosen = new Set(all);
    const pendingCleanup = all.map((id) => ({ id, workspaceId: this.get(id)!.workspaceId }));
    for (const record of pendingCleanup) {
      this.persistence.checkRemoval(record);
      attachmentDirectory(this.paths.home, record.id);
    }
    for (const id of all) {
      const history = this.histories.get(id);
      if (history instanceof SessionLog) history.close();
      this.histories.delete(id);
    }
    this.commit({
      version: this.state.version,
      sessions: this.state.sessions.filter((entry) => !chosen.has(entry.id)),
      pendingCleanup,
    });
    for (const id of all) {
      this.logErrors.delete(id);
      this.indexes.delete(id);
      this.runtimeScopes.delete(id);
    }
    try {
      await this.cleanResources();
    } finally {
      for (const id of all) {
        void this.ctx
          .parallel('session/membership-changed', id)
          .catch((error) => this.ctx.logger.error(error));
        this.notify(id);
      }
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
    return this.transactResources(() => this.cleanResources());
  }

  private async cleanResources() {
    const pending = this.state.pendingCleanup;
    if (!pending?.length) return;
    this.assertCatalogValid();
    await this.forgetScopes?.(pending.map<ScopeAddress>(({ id }) => `session:${id}`));
    this.removePending(pending);
  }

  private removePending(pending: readonly SessionIdentity[]) {
    this.assertCatalogValid();
    for (const entry of pending) {
      this.persistence.remove(entry);
      deleteAttachments(this.paths.home, entry.id);
    }
    this.commit({ version: this.state.version, sessions: this.state.sessions });
  }
}
