import {
  recordIn,
  type PluginEntry,
  type SessionCommit,
  type SessionLogPort,
  type SessionLogReader,
} from './log-api.ts';
import { DomainError } from '@mini-harness/platform/errors';
import { freezeJson } from '@mini-harness/platform/json';
import { randomUUID } from 'node:crypto';
import type { WorkspacePort } from '@mini-harness/workspaces/api';
import type { PluginRecordQuery, RecordOwner, SessionChange, SessionRecords, Sessions } from './records.ts';
import {
  createScopeKey,
  scopeParentOf,
  setScopeParent,
  type ScopeKey,
} from '@mini-harness/plugin-api/scopes';
import type { ScopeAddress } from '@mini-harness/plugin-api/configuration';
import type { SessionRecord } from './shared/identity.ts';
import { SessionHistory, type HistoryIndex } from './history.ts';
import { SessionLog } from './log.ts';
import { validateCatalog } from './catalog.ts';
import { exportHistory } from './jsonl.ts';
import {
  attachmentId,
  type SessionAttachment,
  type SessionCatalog,
  type SessionPersistence,
} from './persistence.ts';

type Participant = Parameters<Sessions['beforeDelete']>[0];

export class SessionRegistry implements Sessions {
  private state: SessionCatalog;
  private catalogFailure?: DomainError;
  private readonly deleting = new Set<string>();
  private readonly deletions = new Set<Promise<string[]>>();
  private readonly participants = new Set<Participant>();
  private readonly logs = new Map<string, SessionLog>();
  private readonly runtimeScopes = new Map<string, ScopeKey>();
  private readonly indexes = new Map<string, HistoryIndex>();
  private readonly logErrors = new Map<string, string>();
  private closing = false;
  private pendingDeletion = Promise.resolve();
  readonly events = new EventTarget();

  constructor(
    private readonly persistence: SessionPersistence,
    private readonly workspaceService: () => WorkspacePort | undefined = () => undefined,
    private readonly forgetScopes?: (keys: ScopeAddress[]) => Promise<void>,
    private readonly isComposingProfile: () => boolean = () => false,
  ) {
    this.state = persistence.loadCatalog();
    validateCatalog(this.state, workspaceService());
    for (const record of this.state.sessions) {
      const history = new SessionHistory();
      try {
        persistence.recoverHistory(record, (entries) => history.loadEntries(entries));
        this.indexes.set(record.id, history.index);
      } catch (error) {
        this.fault(record.id, error);
      }
    }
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

  private notify(id: string, deleted = false, commit?: SessionCommit) {
    this.events.dispatchEvent(new CustomEvent<SessionChange>('change', { detail: { id, deleted, commit } }));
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

  runScope(id: string): ScopeKey | undefined {
    const record = this.get(id);
    if (!record) return;
    let key = this.runtimeScopes.get(id);
    if (!key) {
      const standing = createScopeKey(
        record.parentId
          ? this.runScope(record.parentId)
          : record.workspaceId
            ? this.workspaceService()?.scope(record.workspaceId)
            : undefined,
      );
      this.runtimeScopes.set(id, (key = createScopeKey(standing)));
    }
    return key;
  }

  /** Rebind the domain's existing roots when the optional workspace provider changes. */
  bindWorkspaces(workspaces?: WorkspacePort) {
    for (const { id, parentId, workspaceId } of this.state.sessions) {
      if (parentId) continue;
      const run = this.runtimeScopes.get(id);
      const key = run && scopeParentOf(run);
      if (key) setScopeParent(key, workspaceId ? workspaces?.scope(workspaceId) : undefined);
    }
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

  beforeDelete(handler: Participant) {
    this.participants.add(handler);
    return () => {
      this.participants.delete(handler);
    };
  }

  /** Stop accepting work; existing writers remain available while runs drain. */
  async close() {
    this.closing = true;
    await Promise.allSettled(this.deletions);
  }

  dispose() {
    this.bindWorkspaces();
    this.closing = true;
    for (const log of this.logs.values()) log.close();
    this.logs.clear();
  }

  create({ parentId = null, title, workspaceId }: Parameters<Sessions['create']>[0] = {}) {
    this.assertOpen();
    const parent = parentId ? this.assertAvailable(parentId) : undefined;
    if (parent && workspaceId !== undefined && workspaceId !== parent.workspaceId)
      throw new DomainError('invalid_input', 'Conversation workspace does not match its parent');
    const targetWorkspace = parent
      ? parent.workspaceId
      : workspaceId === undefined
        ? (this.workspaceService()?.defaultId ?? null)
        : workspaceId;
    if (targetWorkspace !== null) {
      const workspaces = this.workspaceService();
      if (!workspaces) throw new DomainError('unavailable', 'Workspace service unavailable');
      if (!parent) workspaces.assertAvailable(targetWorkspace);
      const workspace = workspaces.get(targetWorkspace);
      workspaces.resolveRoot(workspace.path, workspace.id);
    }
    const session: SessionRecord = {
      id: randomUUID(),
      title: title?.slice(0, 140) || 'New conversation',
      titleSource: title ? 'manual' : 'auto',
      workspaceId: targetWorkspace,
      parentId,
      createdAt: new Date().toISOString(),
    };
    this.commit({ ...this.state, sessions: [...this.state.sessions, session] });
    this.events.dispatchEvent(new CustomEvent('membership', { detail: session.id }));
    this.notify(session.id);
    return { ...session };
  }

  private replace(item: SessionRecord, patch: Partial<SessionRecord>) {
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

  storeAttachments(id: string, files: readonly SessionAttachment[]) {
    const record = this.assertAvailable(id);
    for (const { id, bytes } of files) {
      if (attachmentId(bytes) !== id)
        throw new DomainError('invalid_input', 'Invalid attachment content identity');
    }
    if (files.length) this.persistence.storeAttachments(record, files);
  }

  private attachmentBytes(record: SessionRecord, id: string) {
    const bytes = this.persistence.readAttachment(record, id);
    if (bytes && attachmentId(bytes) !== id)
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
    const detail = error instanceof Error ? error.message : String(error);
    if (this.logErrors.get(id) === detail) return;
    this.logErrors.set(id, detail);
    console.error('Conversation log ' + id, error);
    this.events.dispatchEvent(new CustomEvent<string>('log-fault', { detail: id }));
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
      const history = new SessionHistory();
      history.loadEntries(this.persistence.readHistory(record));
      return history;
    });
  }

  private assertLogReadable(id: string) {
    if (this.logErrors.has(id))
      throw new DomainError('unavailable', 'Conversation log is unavailable. See session diagnostics.');
  }

  private readEntry(id: string, entryId: string, index: HistoryIndex) {
    const log = this.logs.get(id);
    if (log) return log.entry(entryId);
    const seq = index.entries.get(entryId);
    if (seq === undefined) return;
    const record = this.get(id)!;
    return this.accessHistory(id, () => {
      const entry = this.persistence.readEntry(record, seq);
      if (entry.id !== entryId || entry.seq !== seq) throw new Error('Indexed session record has changed');
      freezeJson(entry);
      return entry;
    });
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
    const selected = candidates.slice(limit === undefined ? 0 : Math.max(0, candidates.length - limit));
    return selected.map((entryId) => {
      const entry = recordIn<Data>(this.readEntry(id, entryId, index), namespace);
      if (!entry) throw new Error('Invalid indexed plugin record');
      return entry;
    });
  }

  log(id: string): SessionLogPort {
    const existing = this.logs.get(id);
    if (existing) {
      this.logs.delete(id);
      this.logs.set(id, existing);
      return existing;
    }
    const record = this.assertAvailable(id);
    if (this.logErrors.has(id) && [...this.participants].some(({ busy }) => busy?.(id)))
      throw new DomainError('unavailable', 'The conversation must finish before reopening its log');
    const log = this.accessHistory(
      id,
      () =>
        new SessionLog(
          record,
          this.persistence,
          (commit) => this.notify(id, false, commit),
          (error) => {
            this.logs.delete(id);
            this.indexes.delete(id);
            this.fault(id, error);
          },
        ),
    );
    this.logs.set(id, log);
    this.indexes.set(id, log.index);
    if (this.logErrors.delete(id)) this.notify(id);
    for (const [key, candidate] of this.logs) {
      if (this.logs.size <= 32) break;
      if (key === id || [...this.participants].some(({ busy }) => busy?.(key))) continue;
      candidate.close();
      this.logs.delete(key);
    }
    return log;
  }

  inspectLog<T>(id: string, read: (log: SessionLogReader) => T): T {
    this.assertLogReadable(id);
    return read(this.logs.get(id) ?? this.readHistory(this.assertAvailable(id)));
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
          displays: display && [{ ...display, owner }],
        }).id;
      },
    };
  }

  workspacePath(id: string) {
    const item = this.get(id);
    if (!item) throw new DomainError('not_found', 'Conversation not found');
    if (item.workspaceId === null) return;
    const workspaces = this.workspaceService();
    if (!workspaces) return;
    const workspace = workspaces.get(item.workspaceId);
    return workspaces.resolveRoot(workspace.path, workspace.id);
  }

  depth(id: string) {
    let record = this.get(id);
    if (!record) throw new DomainError('not_found', 'Conversation not found');
    const ancestors = new Set([id]);
    while (record.parentId) {
      if (ancestors.has(record.parentId)) throw new Error('Invalid conversation ancestry');
      ancestors.add(record.parentId);
      record = this.get(record.parentId);
      if (!record) throw new DomainError('not_found', 'Parent conversation not found');
    }
    return ancestors.size - 1;
  }

  descendants(ids: string[]) {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !this.get(id)))
      throw new DomainError('invalid_input', 'Unknown conversation');
    const children = new Map<string | null, string[]>();
    for (const { id, parentId } of this.state.sessions) {
      const siblings = children.get(parentId) ?? [];
      siblings.push(id);
      children.set(parentId, siblings);
    }
    const selected = new Set(ids);
    for (const id of selected) for (const child of children.get(id) ?? []) selected.add(child);
    return [...selected];
  }

  modifiedAt(record: SessionRecord) {
    return this.indexes.get(record.id)?.modifiedAt ?? record.createdAt;
  }

  export(ids: string[]) {
    return this.descendants(ids).map((id) => {
      const record = this.assertAvailable(id);
      if ([...this.participants].some(({ busy }) => busy?.(id)))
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
    return this.deleteOwnedTree(this.list(workspaceId).map(({ id }) => id));
  }

  private deleteOwnedTree(ids: string[]) {
    if (this.isComposingProfile())
      throw new DomainError('conflict', 'A plugin cannot delete conversations during Profile composition');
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
      const participants = [...this.participants];
      await Promise.all(participants.map(({ quiesce }) => quiesce(all)));
      const operation = this.pendingDeletion.then(() => this.deleteRecords(all));
      this.pendingDeletion = operation.catch(() => {});
      await operation;
      return all;
    } finally {
      for (const id of all) this.deleting.delete(id);
    }
  }

  private async deleteRecords(all: string[]) {
    await this.recoverDeletion();
    if (!all.length) return;
    this.assertCatalogValid();
    const chosen = new Set(all);
    const pendingDelete = all.map((id) => ({ id, workspaceId: this.get(id)!.workspaceId }));
    for (const record of pendingDelete) this.persistence.checkRemoval(record);
    for (const id of all) {
      this.logs.get(id)?.close();
      this.logs.delete(id);
    }
    this.commit({
      sessions: this.state.sessions.filter((entry) => !chosen.has(entry.id)),
      pendingDelete,
    });
    for (const id of all) {
      this.logErrors.delete(id);
      this.indexes.delete(id);
      this.runtimeScopes.delete(id);
    }
    try {
      await this.recoverDeletion();
    } finally {
      for (const id of all) {
        this.events.dispatchEvent(new CustomEvent('membership', { detail: id }));
        this.notify(id, true);
      }
    }
  }

  async recoverDeletion() {
    const pending = this.state.pendingDelete;
    if (!pending?.length) return;
    this.assertCatalogValid();
    await this.forgetScopes?.(pending.map<ScopeAddress>(({ id }) => `session:${id}`));
    this.assertCatalogValid();
    for (const entry of pending) this.persistence.remove(entry);
    this.commit({ sessions: this.state.sessions });
  }
}
