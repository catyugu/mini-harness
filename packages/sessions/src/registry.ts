import { displayRecords } from './projection.ts';
import type { RecordAppend } from './shared/display-record.ts';
import { userContent } from './user-content.ts';
import type { PluginEntry, SessionEntry, SessionEvent, SessionLogPort, SessionLogReader } from './log-api.ts';
import { DomainError } from '@mini-harness/platform/errors';
import { randomUUID } from 'node:crypto';
import { lstatSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { writeJson } from '@mini-harness/platform/json';
import type { Paths } from '@mini-harness/platform/runtime-paths';
import type { WorkspacePort } from '@mini-harness/workspaces/api';
import type { PluginRecordQuery, RecordOwner, SessionRecords, SessionStore } from './records.ts';
import {
  createScopeKey,
  scopeParentOf,
  setScopeParent,
  type ScopeKey,
} from '@mini-harness/plugin-api/scopes';
import type { ScopeAddress } from '@mini-harness/plugin-api/configuration';
import type { CapabilityObservation } from '@mini-harness/plugin-api/observations';
import type { ConversationPermission, SessionRecord } from './shared/identity.ts';
import { advancesBranch, SessionLog, type LogIndex } from './log.ts';
import { readRecordAt, syncDirectory, type RecordAddress } from './record-log.ts';
import { loadCatalog, type CatalogState } from './catalog.ts';
import {
  attachmentDirectory,
  deleteAttachments,
  missing,
  nativeFile,
  readAttachmentFile,
  storeAttachments,
} from './storage.ts';
import { imageMimeType, prepareInput } from '@mini-harness/input/prepare';
import type { Attachment } from '@mini-harness/input/message';

type Participant = Parameters<SessionStore['beforeDelete']>[0];

const profileScopes = new WeakMap<Paths, Map<string, ScopeKey>>();

export class SessionRegistry implements SessionStore {
  private state: CatalogState;
  private readonly deleting = new Set<string>();
  private readonly deletions = new Set<Promise<string[]>>();
  private readonly participants = new Set<Participant>();
  private readonly userWaits = new Map<string, Set<() => void>>();
  private readonly logs = new Map<string, SessionLog>();
  private readonly runtimeScopes: Map<string, ScopeKey>;
  private readonly indexes = new Map<string, { projection: LogIndex; record: SessionRecord }>();
  private readonly logErrors = new Map<string, string>();
  private closing = false;
  private pendingDeletion = Promise.resolve();
  readonly events = new EventTarget();

  constructor(
    private readonly paths: Paths,
    private readonly workspaceService: () => WorkspacePort | undefined = () => undefined,
    private readonly observe?: (event: CapabilityObservation, key?: ScopeKey) => void,
    private readonly forgetScopes?: (keys: ScopeAddress[]) => Promise<void>,
  ) {
    this.runtimeScopes = profileScopes.get(paths) ?? new Map();
    profileScopes.set(paths, this.runtimeScopes);
    this.state = loadCatalog(paths, workspaceService());
    this.bindWorkspaces(workspaceService());
    for (const record of this.state.sessions) {
      try {
        this.openLog(record, 'recover')?.close();
      } catch (error) {
        if (!(error instanceof DomainError && error.code === 'unavailable')) throw error;
      }
    }
  }

  private commit(state: CatalogState) {
    writeJson(this.paths.registry, state);
    syncDirectory(this.paths.home);
    this.state = state;
  }

  private notify(
    id: string,
    deleted = false,
    queue = false,
    record?: RecordAppend,
    entryType?: SessionEntry['type'],
  ) {
    this.events.dispatchEvent(
      new CustomEvent('change', { detail: { id, deleted, queue, record, entryType } }),
    );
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
    if (this.deleting.has(id)) throw new DomainError('conflict', 'Conversation is being deleted');
    const record = this.get(id);
    if (!record) throw new DomainError('not_found', 'Conversation not found');
    if (record.workspaceId) this.workspaceService()?.assertAvailable(record.workspaceId);
    return record;
  }

  waitingForUser(id: string) {
    return this.userWaits.has(id);
  }

  waitForUser(id: string, signal: AbortSignal) {
    signal.throwIfAborted();
    this.assertAvailable(id);
    const waits = this.userWaits.get(id) ?? new Set<() => void>();
    const first = waits.size === 0;
    const release = () => {
      if (!waits.delete(release)) return;
      signal.removeEventListener('abort', release);
      if (!waits.size && this.userWaits.delete(id)) this.notify(id);
    };
    waits.add(release);
    this.userWaits.set(id, waits);
    signal.addEventListener('abort', release, { once: true });
    if (first) this.notify(id);
    return release;
  }

  private clearUserWaits(id: string) {
    const waits = this.userWaits.get(id);
    if (!waits) return;
    this.userWaits.delete(id);
    for (const release of waits) release();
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
    for (const id of this.userWaits.keys()) this.clearUserWaits(id);
    for (const log of this.logs.values()) log.close();
    this.logs.clear();
  }

  create({
    parentId = null,
    title,
    workspaceId,
    permission = 'standard',
  }: Parameters<SessionStore['create']>[0] = {}) {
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
      permission,
    };
    this.commit({ ...this.state, sessions: [...this.state.sessions, session] });
    this.events.dispatchEvent(new CustomEvent('membership', { detail: session.id }));
    this.notify(session.id);
    this.observe?.({ type: 'session-created', sessionId: session.id }, this.runScope(session.id));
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

  setPermission(id: string, permission: ConversationPermission) {
    const record = this.replace(this.assertAvailable(id), { permission });
    this.events.dispatchEvent(new CustomEvent('permission', { detail: record }));
    return record;
  }

  rename(id: string, title: string, source: SessionRecord['titleSource'] = 'manual') {
    const record = this.assertAvailable(id);
    if (source === 'auto' && record.titleSource === 'manual') return record;
    return this.replace(record, {
      title: source === 'auto' ? title.slice(0, 72) : title,
      titleSource: source,
    });
  }

  private nativeFile(record: Pick<SessionRecord, 'id' | 'workspaceId'>) {
    return nativeFile(this.paths, record);
  }

  prepareInput(id: string, text: unknown, attachments?: Attachment[]) {
    const record = this.assertAvailable(id);
    const { files, ...prepared } = prepareInput(text, attachments);
    if (files.length) {
      const directory = attachmentDirectory(this.nativeFile(record), true)!;
      storeAttachments(directory, files);
      syncDirectory(directory);
      syncDirectory(dirname(directory));
      syncDirectory(dirname(dirname(directory)));
    }
    return prepared;
  }

  attachmentDirectory(id: string) {
    const record = this.assertAvailable(id);
    return attachmentDirectory(this.nativeFile(record));
  }

  readAttachment(id: string, attachmentId: string) {
    const directory = this.attachmentDirectory(id);
    return directory ? readAttachmentFile(directory, attachmentId) : undefined;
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
    this.notify(id);
  }

  private openLog(record: SessionRecord, mode: 'read' | 'write' | 'recover') {
    const { id } = record;
    const writable = mode !== 'read';
    const onChange = (entry: SessionEntry, log: SessionLog) => {
      const delivery = entry.type === 'message' && entry.inboxId;
      if (delivery && log.firstUserInputId() === entry.id) {
        const title = entry.presentation?.userText || entry.presentation?.attachments[0]?.name;
        if (title) this.rename(id, title, 'auto');
      }
      const inbox = entry.type.startsWith('inbox-');
      if (inbox || delivery) this.notify(id, false, true);
      if (!inbox && entry.type !== 'model-request' && entry.type !== 'tool-schema')
        this.notify(
          id,
          false,
          false,
          advancesBranch(entry) &&
            (entry.displays?.length || (entry.type !== 'message' && entry.type !== 'tool-accepted'))
            ? { leafId: entry.id, records: structuredClone(displayRecords(entry)) }
            : undefined,
          entry.type,
        );
    };
    let log: SessionLog | undefined;
    try {
      const file = nativeFile(this.paths, record, mode === 'write');
      if (mode === 'recover') lstatSync(file);
      log = new SessionLog(
        file,
        id,
        record.createdAt,
        writable ? onChange : undefined,
        !writable,
        (error) => {
          if (this.logs.get(id) === log) this.logs.delete(id);
          this.indexes.delete(id);
          this.fault(id, error);
        },
      );
      if (writable) {
        this.indexes.set(id, { projection: log.index, record });
        if (this.logErrors.delete(id)) this.notify(id);
      }
      return log;
    } catch (error) {
      log?.close();
      if (mode !== 'write' && missing(error)) return;
      this.fault(id, error instanceof Error ? (error.cause ?? error) : error);
      throw new DomainError(
        'unavailable',
        'This conversation log could not be opened. See session diagnostics.',
        { cause: error },
      );
    }
  }

  private readIndexed(record: SessionRecord, address: RecordAddress) {
    return (
      this.logs.get(record.id)?.indexedEntry(address.id) ??
      readRecordAt<SessionEvent>(nativeFile(this.paths, record, false), address)
    );
  }

  messageEntry(id: string, entryId: string) {
    const index = this.indexes.get(id);
    const address = index?.projection.messages.get(entryId);
    if (!index || !address) return;
    const entry = this.readIndexed(index.record, address);
    if (entry.type !== 'message') throw new Error('Invalid indexed message');
    return entry;
  }

  pluginRecords<Data>(id: string, owner: RecordOwner, query?: PluginRecordQuery): PluginEntry<Data>[] {
    const index = this.indexes.get(id);
    const addresses = index?.projection.records.get(owner.instanceId);
    if (!index || !addresses) return [];
    const candidates =
      query && 'key' in query
        ? [addresses.get(query.key)].filter((address) => address !== undefined)
        : Array.from(addresses).flatMap(([key, address]) =>
            !query?.keyPrefix || key.startsWith(query.keyPrefix) ? [address] : [],
          );
    const limit = query && 'limit' in query ? query.limit : undefined;
    const selected = candidates.slice(limit === undefined ? 0 : Math.max(0, candidates.length - limit));
    return selected.map((address) => {
      const entry = this.readIndexed(index.record, address);
      if (entry.type !== 'plugin-record' || entry.owner.pluginId !== owner.pluginId)
        throw new Error('Invalid indexed plugin record');
      return entry as PluginEntry<Data>;
    });
  }

  readyInboxSessions() {
    return [...this.indexes.values()]
      .filter(({ projection }) => projection.wake)
      .map(({ record }) => record.id);
  }

  hasInbox(sessionId: string, messageId: string) {
    return this.indexes.get(sessionId)?.projection.inboxIds.has(messageId) ?? false;
  }

  log(id: string): SessionLogPort {
    return this.writer(id);
  }

  private writer(id: string) {
    const existing = this.logs.get(id);
    if (existing) {
      this.logs.delete(id);
      this.logs.set(id, existing);
      return existing;
    }
    const record = this.assertAvailable(id);
    if (this.logErrors.has(id) && [...this.participants].some(({ busy }) => busy?.(id)))
      throw new DomainError('unavailable', 'The conversation must finish before reopening its log');
    const log = this.openLog(record, 'write');
    if (!log) throw new Error('Could not open conversation log');
    this.logs.set(id, log);
    for (const [key, candidate] of this.logs) {
      if (this.logs.size <= 32) break;
      if (key === id || [...this.participants].some(({ busy }) => busy?.(key))) continue;
      candidate.close();
      this.logs.delete(key);
    }
    return log;
  }

  revisionTarget(id: string, sourceEntryId: string, expectedLeafId: string | null) {
    this.assertAvailable(id);
    if (
      typeof sourceEntryId !== 'string' ||
      !/^[a-f0-9]{8,64}$/i.test(sourceEntryId) ||
      (expectedLeafId !== null &&
        (typeof expectedLeafId !== 'string' || !/^[a-f0-9]{8,64}$/i.test(expectedLeafId)))
    )
      throw new DomainError('invalid_input', 'Invalid revision target');
    const target = this.inspectLog(
      id,
      (log) => {
        if (log.projection().leafId !== expectedLeafId)
          throw new DomainError('conflict', 'Conversation changed; refresh before editing');
        const source = log.branch().find((entry) => entry.id === sourceEntryId);
        if (source?.type !== 'message' || source.message.role !== 'user') return;
        const { attachments } = userContent(source.message.content, source.presentation);
        return {
          parentId: source.parentId,
          images: attachments.flatMap(({ name, mimeType, data }) => (data ? [{ name, mimeType, data }] : [])),
          textFiles: attachments
            .filter((file) => !file.id && !imageMimeType.test(file.mimeType))
            .map(({ name }) => name),
        };
      },
      true,
    );
    if (!target) throw new DomainError('invalid_input', 'User message not found on active branch');
    return target;
  }

  inspectLog<T>(id: string, read: (log: SessionLogReader) => T, strict = false): T | undefined {
    const existing = this.logs.get(id);
    if (existing) return read(existing);
    const record = this.get(id);
    if (!record) return;
    try {
      const log = this.openLog(record, 'read');
      if (!log) return;
      try {
        return read(log);
      } finally {
        log.close();
      }
    } catch (error) {
      if (!strict && error instanceof DomainError && error.code === 'unavailable') return;
      throw error;
    }
  }

  history(id: string): ReturnType<SessionStore['history']> {
    this.assertAvailable(id);
    return (
      this.inspectLog(
        id,
        (log) => {
          const { timeline, leafId, model } = log.projection();
          return { timeline, leafId, model };
        },
        true,
      ) ?? { timeline: [], leafId: null }
    );
  }

  records<Data = unknown>(id: string, owner: RecordOwner): SessionRecords<Data> {
    this.assertAvailable(id);
    return {
      list: () =>
        this.inspectLog(
          id,
          (log) =>
            log.branch().flatMap((entry) => {
              return entry.type === 'plugin-record' &&
                entry.owner.instanceId === owner.instanceId &&
                entry.owner.pluginId === owner.pluginId
                ? [{ id: entry.id, timestamp: entry.timestamp, data: structuredClone(entry.data) as Data }]
                : [];
            }),
          true,
        ) ?? [],
      append: async (data, display) => {
        this.assertAvailable(id);
        return this.log(id).append({
          type: 'plugin-record',
          owner,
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
    try {
      return lstatSync(nativeFile(this.paths, record, false)).mtime.toISOString();
    } catch {
      return record.createdAt;
    }
  }

  export(ids: string[]) {
    return this.descendants(ids).map((id) => {
      const record = this.assertAvailable(id);
      if ([...this.participants].some(({ busy }) => busy?.(id)))
        throw new DomainError('invalid_input', 'Stop active conversations before exporting them');
      this.nativeFile(record);
      const log = this.writer(id);
      const attachments: Record<string, string> = {};
      for (const entry of log.entries()) {
        const input =
          entry.type === 'message'
            ? entry.presentation
            : entry.type === 'inbox-enqueued'
              ? entry.item.input
              : undefined;
        for (const file of input?.attachments ?? []) {
          if (!file.id || Object.hasOwn(attachments, file.id)) continue;
          const bytes = this.readAttachment(id, file.id);
          if (!bytes) throw new Error('Missing uploaded attachment: ' + file.name);
          attachments[file.id] = bytes.toString('base64');
        }
      }
      return { ...record, log: log.serialize(), attachments };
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
    const operation = this.deleteTree(ids).finally(() => this.deletions.delete(operation));
    this.deletions.add(operation);
    return operation;
  }

  private async deleteTree(ids: string[]) {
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
    const chosen = new Set(all);
    const pendingDelete = all.map((id) => {
      const record = this.get(id);
      if (!record) throw new Error('Conversation disappeared during deletion');
      attachmentDirectory(this.nativeFile(record));
      this.logs.get(id)?.close();
      this.logs.delete(id);
      this.logErrors.delete(id);
      this.indexes.delete(id);
      return { id, workspaceId: record.workspaceId };
    });
    if (all.length) {
      const locations = all.map((id) => ({ id, key: this.runScope(id) }));
      this.commit({
        ...this.state,
        sessions: this.state.sessions.filter((entry) => !chosen.has(entry.id)),
        pendingDelete,
      });
      await this.recoverDeletion();
      for (const { id, key } of locations) {
        this.clearUserWaits(id);
        this.events.dispatchEvent(new CustomEvent('membership', { detail: id }));
        this.notify(id, true);
        this.observe?.({ type: 'session-deleted', sessionId: id }, key);
        this.runtimeScopes.delete(id);
      }
    }
  }

  async recoverDeletion() {
    const pending = this.state.pendingDelete;
    if (!pending?.length) return;
    await this.forgetScopes?.(pending.map<ScopeAddress>(({ id }) => `session:${id}`));
    for (const entry of pending) {
      if (this.state.sessions.some((record) => record.id === entry.id))
        throw new Error('Deletion journal includes an active conversation');
      const file = this.nativeFile(entry);
      deleteAttachments(file);
      try {
        unlinkSync(file);
      } catch (error) {
        if (!missing(error)) throw error;
      }
      syncDirectory(dirname(file));
    }
    this.commit({ sessions: this.state.sessions });
  }
}
