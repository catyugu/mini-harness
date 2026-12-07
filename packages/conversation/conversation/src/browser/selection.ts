import type { Context } from 'mini-harness/cordis';
import type { SessionsData } from './session-data/api.ts';
import type { WorkspacesData } from '@mini-harness/workspaces/browser/api';

const workspaceKey = 'mini-harness-workspace';
const sessionKey = 'mini-harness-active';

export class Selection {
  private readonly changes = new EventTarget();
  private workspace = localStorage.getItem(workspaceKey) ?? undefined;
  private conversation: string | undefined;
  private visit = new AbortController();
  private readonly deletions = new Set<ReadonlySet<string>>();

  constructor(
    private readonly sessions: SessionsData,
    private readonly workspaces: WorkspacesData,
    lifetime: AbortSignal,
  ) {
    const remembered = sessionStorage.getItem(sessionKey);
    this.reconcile();
    const available = sessions.get().filter(({ workspaceId }) => this.hasWorkspace(workspaceId));
    const initial =
      available.find(({ id }) => id === remembered) ??
      available.find(({ ownerId, workspaceId }) => !ownerId && workspaceId === this.workspace) ??
      available.find(({ ownerId, workspaceId }) => !ownerId && workspaceId === null);
    if (initial) this.set(initial.workspaceId ?? undefined, initial.id);
    else sessionStorage.removeItem(sessionKey);

    sessions.subscribe(this.reconcile, lifetime);
    workspaces.subscribe(this.reconcile, lifetime);
    lifetime.addEventListener('abort', () => this.visit.abort(), { once: true });
  }

  get selectedWorkspace() {
    return this.workspace;
  }

  get activeConversation() {
    return this.conversation;
  }

  get signal() {
    return this.visit.signal;
  }

  scope() {
    return this.workspace ? { workspaceId: this.workspace, sessionId: this.conversation } : undefined;
  }

  selectWorkspace(id: string) {
    if (!this.workspaces.find(id)) throw new Error('Workspace not found');
    if (this.workspace !== id) this.set(id, undefined);
  }

  selectConversation(id: string) {
    const session = this.sessions.find(id);
    if (!session || !this.hasWorkspace(session.workspaceId)) throw new Error('Conversation not found');
    if (!this.isDeleting(id)) this.set(session.workspaceId ?? undefined, id);
  }

  async removeConversations(ids: string[]) {
    const deletion = new Set(ids);
    this.deletions.add(deletion);
    if (this.conversation && this.isDeleting(this.conversation)) this.clearConversation();
    try {
      await this.sessions.remove(ids);
    } finally {
      this.deletions.delete(deletion);
    }
  }

  clearConversation() {
    this.set(this.workspace, undefined, true);
  }

  subscribe(listener: () => void, signal: AbortSignal) {
    this.changes.addEventListener('change', listener, { signal });
  }

  private isDeleting(id: string) {
    if (!this.deletions.size) return false;
    for (let current: string | null = id; current; current = this.sessions.find(current)?.ownerId ?? null) {
      for (const deletion of this.deletions) if (deletion.has(current)) return true;
    }
    return false;
  }

  private hasWorkspace(workspace: string | null) {
    return workspace === null || !!this.workspaces.find(workspace);
  }

  private reconcile = () => {
    const active = this.sessions.find(this.conversation);
    if (active && this.hasWorkspace(active.workspaceId)) {
      this.set(active.workspaceId ?? undefined, active.id);
    } else {
      const workspace = this.workspace && this.workspaces.find(this.workspace);
      this.set(workspace ? workspace.id : this.workspaces.get()[0]?.id, undefined);
    }
  };

  private set(workspace: string | undefined, conversation: string | undefined, forceVisit = false) {
    if (!forceVisit && workspace === this.workspace && conversation === this.conversation) return;
    const previous = this.visit;
    this.visit = new AbortController();
    this.workspace = workspace;
    this.conversation = conversation;
    if (workspace) localStorage.setItem(workspaceKey, workspace);
    else localStorage.removeItem(workspaceKey);
    if (conversation) sessionStorage.setItem(sessionKey, conversation);
    else sessionStorage.removeItem(sessionKey);
    previous.abort();
    this.changes.dispatchEvent(new Event('change'));
  }
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniSelection: Selection;
  }
}

export default {
  inject: ['miniSessions', 'miniWorkspaces'],
  provide: ['miniSelection'],
  apply(ctx: Context) {
    ctx.provide('miniSelection', new Selection(ctx.miniSessions, ctx.miniWorkspaces, ctx.fiber.signal));
  },
};
