import { Service, type Context } from '@mini-harness/cordis';
import { fileView } from '@mini-harness/file-access';
import { createScopeKey, type ScopeKey } from '@mini-harness/scopes';
import { DomainError } from '@mini-harness/operation-error';
import { lstatSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { withLease, tryLease } from '@mini-harness/file-lease';
import { readJson, writeJson } from '@mini-harness/json-file';
import { type getPaths } from '@mini-harness/environment';

import type { WorkspaceRecord } from '@mini-harness/workspaces';
import { canonicalWorkspacePath, workspaceId } from './identity.ts';

const defaultWorkspaceName = 'default-workspace';

interface CatalogState {
  unit: { name: 'workspace'; version: 1 };
  global: { workspaceIds: string[] };
  tables: { workspaces: Record<string, Omit<WorkspaceRecord, 'id'>> };
}

// Resource identity lasts for the Profile, not for an activation of its service.
const profileScopes = new WeakMap<ReturnType<typeof getPaths>, Map<string, ScopeKey>>();

interface CatalogLifecycle {
  change(): void;
  membership(id: string): void;
  deleteSessions(id: string): Promise<string[]>;
  forgetScope(id: string): Promise<void>;
  assertRemovable(): void;
}

export class WorkspaceCatalog {
  private readonly file: string;
  private readonly stateRoot: string;
  private readonly runtimeScopes: Map<string, ScopeKey>;
  private readonly removing = new Map<string, Promise<{ removed: string; deleted: string[] }>>();
  private closing = false;

  constructor(
    private readonly ctx: Context,
    private readonly lifecycle: CatalogLifecycle,
  ) {
    const paths = ctx.harnessState.paths;
    this.runtimeScopes = profileScopes.get(paths) ?? new Map();
    profileScopes.set(paths, this.runtimeScopes);
    this.file = join(paths.home, 'storages', 'workspace.json');
    mkdirSync(paths.home, { recursive: true, mode: 0o700 });
    this.stateRoot = canonicalWorkspacePath(paths.home);
    withLease(this.file + '.lock', () => {
      if (this.records.length === 0) {
        const root = join(this.stateRoot, defaultWorkspaceName);
        mkdirSync(root, { recursive: true, mode: 0o700 });
        this.persist([{ id: workspaceId(root), path: root, name: defaultWorkspaceName }]);
      }
    });
  }

  private get records(): WorkspaceRecord[] {
    const saved = readJson<CatalogState | null>(this.file, null);
    if (saved === null) return [];
    const ids = saved.global?.workspaceIds;
    const table = saved.tables?.workspaces;
    if (
      saved.unit?.name !== 'workspace' ||
      saved.unit.version !== 1 ||
      !Array.isArray(ids) ||
      !table ||
      Array.isArray(table) ||
      new Set(ids).size !== Object.keys(table).length ||
      ids.length !== Object.keys(table).length
    )
      throw new Error('Invalid workspace storage unit');
    return ids.map((id) => {
      const record = table[id];
      if (!Object.hasOwn(table, id) || !record) throw new Error('Invalid workspace storage unit');
      return { ...record, id };
    });
  }

  private persist(records: WorkspaceRecord[]) {
    const unit: CatalogState = {
      unit: { name: 'workspace', version: 1 },
      global: { workspaceIds: records.map(({ id }) => id) },
      tables: {
        workspaces: Object.fromEntries(records.map(({ id, ...record }) => [id, record])),
      },
    };
    writeJson(this.file, unit);
  }

  private directory(path: string) {
    if (typeof path !== 'string' || !isAbsolute(path))
      throw new DomainError('invalid_input', 'Enter an absolute directory path');
    const target = canonicalWorkspacePath(path);
    if (!statSync(target).isDirectory())
      throw new DomainError('invalid_input', 'Select an existing directory');
    return target;
  }

  get defaultId() {
    return this.records[0]?.id;
  }

  list() {
    return this.records;
  }

  scope(id: string) {
    if (!this.records.some((record) => record.id === id)) return;
    let key = this.runtimeScopes.get(id);
    if (!key) this.runtimeScopes.set(id, (key = createScopeKey()));
    return key;
  }

  private find(records: WorkspaceRecord[], id: string) {
    const record = records.find((item) => item.id === id);
    if (!record) throw new DomainError('not_found', 'Workspace not found');
    return record;
  }

  get(id: string) {
    return this.find(this.records, id);
  }

  resolveRoot(root: string, id: string) {
    const target = this.directory(root);
    if (workspaceId(target) !== id) throw new DomainError('conflict', 'Workspace directory has changed');
    return target;
  }

  async files(id: string, session: string | null, signal: AbortSignal) {
    const caller = Service.caller(this);
    const lifetime = AbortSignal.any([signal, caller.fiber.signal, this.ctx.fiber.signal]);
    lifetime.throwIfAborted();
    const workspace = this.get(id);
    const scopes = this.ctx.harnessProfileScopes;
    const owner = `workspace:${id}` as const;
    const key = session ? (`session:${session}` as const) : owner;
    if (session && !scopes.address(key).includes(owner))
      throw new DomainError('not_found', 'Conversation not found');
    const scope = await scopes.resolve(key, lifetime);
    const root = this.resolveRoot(workspace.path, id);
    lifetime.throwIfAborted();
    const access = scope.get('harnessFileAccess');
    if (!access) throw new DomainError('unavailable', 'File access is unavailable in this scope');
    return { files: fileView(access, root), root };
  }

  register(path: string, name?: string) {
    const target = this.directory(path);
    const id = workspaceId(target);
    let added = false;
    const workspace = withLease(this.file + '.lock', () => {
      const records = this.records;
      const existing = records.find((item) => item.id === id);
      if (existing) return existing;
      const record = {
        id,
        path: target,
        name: name === undefined ? basename(target) || target : this.name(name),
      };
      this.persist([...records, record]);
      added = true;
      return record;
    });
    if (added) {
      this.lifecycle.change();
      this.lifecycle.membership(id);
    }
    return workspace;
  }

  private name(name: string) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 140)
      throw new DomainError('invalid_input', 'Workspace name must contain 1–140 characters');
    return name.trim();
  }

  rename(id: string, name: string) {
    const updated = withLease(this.file + '.lock', () => {
      const records = this.records;
      const record = this.find(records, id);
      record.name = this.name(name);
      this.persist(records);
      return record;
    });
    this.lifecycle.change();
    return updated;
  }

  reorder(ids: string[]) {
    const ordered = withLease(this.file + '.lock', () => {
      const records = new Map(this.records.map((item) => [item.id, item]));
      if (
        !Array.isArray(ids) ||
        ids.length !== records.size ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !records.has(id))
      )
        throw new DomainError('invalid_input', 'Order must include every registered workspace');
      const result = ids.map((id) => records.get(id)!);
      this.persist(result);
      return result;
    });
    this.lifecycle.change();
    return ordered;
  }

  private reserve(id: string, mode: 'shared' | 'exclusive') {
    if (!/^[a-f0-9]{32}$/.test(id)) throw new DomainError('not_found', 'Workspace not found');
    const lease = tryLease(this.file + '.' + id + '.lock', mode);
    if (!lease) throw new DomainError('conflict', 'Workspace is being deleted');
    return lease;
  }

  retain(id: string) {
    const lease = this.reserve(id, 'shared');
    try {
      this.get(id);
      return lease;
    } catch (error) {
      lease[Symbol.dispose]();
      throw error;
    }
  }

  remove(id: string) {
    this.lifecycle.assertRemovable();
    if (this.closing) throw new DomainError('unavailable', 'Workspaces are closing');
    const lease = this.reserve(id, 'exclusive');
    const work = Promise.resolve()
      .then(async () => {
        this.get(id);
        const deleted = await this.lifecycle.deleteSessions(id);
        await this.lifecycle.forgetScope(id);
        withLease(this.file + '.lock', () => this.persist(this.records.filter((record) => record.id !== id)));
        this.lifecycle.change();
        this.lifecycle.membership(id);
        this.runtimeScopes.delete(id);
        return { removed: id, deleted };
      })
      .finally(() => {
        lease[Symbol.dispose]();
        this.removing.delete(id);
      });
    this.removing.set(id, work);
    return work;
  }

  async close() {
    this.closing = true;
    await Promise.allSettled(this.removing.values());
  }

  browse(path: string) {
    const target = this.directory(path || this.records[0]?.path || homedir());
    const parent = dirname(target);
    const directories = readdirSync(target, { withFileTypes: true })
      .flatMap((entry) => {
        const child = resolve(target, entry.name);
        if (!entry.isDirectory()) return [];
        try {
          if (lstatSync(child).isSymbolicLink() || relative(child, canonicalWorkspacePath(child))) return [];
          return [{ name: entry.name, path: child }];
        } catch {
          return [];
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    return { path: target, parent: parent === target ? null : parent, directories };
  }
}
