import type { Context } from 'mini-harness/cordis';

const workspaceKey = 'mini-harness-workspace';
const sessionKey = 'mini-harness-active';

export class Selection {
  private workspace = localStorage.getItem(workspaceKey) ?? undefined;
  private conversation: string | undefined;
  private visit = new AbortController();
  private readonly deletions = new Set<ReadonlySet<string>>();

  constructor(private readonly ctx: Context) {
    const { miniSessions: sessions, miniWorkspaces: workspaces } = ctx;
    const lifetime = ctx.fiber.signal;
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
    ctx.effect(() => () => this.visit.abort());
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
    if (this.workspace)
      return this.conversation
        ? { workspaceId: this.workspace, sessionId: this.conversation }
        : { workspaceId: this.workspace };
  }

  selectWorkspace(id: string) {
    if (!this.ctx.miniWorkspaces.find(id)) throw new Error('Workspace not found');
    if (this.workspace !== id) this.set(id, undefined);
  }

  selectConversation(id: string) {
    const session = this.ctx.miniSessions.find(id);
    if (!session || !this.hasWorkspace(session.workspaceId)) throw new Error('Conversation not found');
    if (!this.isDeleting(id)) this.set(session.workspaceId ?? undefined, id);
  }

  async removeConversations(ids: string[]) {
    const deletion = new Set(ids);
    this.deletions.add(deletion);
    if (this.conversation && this.isDeleting(this.conversation)) this.clearConversation();
    try {
      await this.ctx.miniSessions.remove(ids);
    } finally {
      this.deletions.delete(deletion);
    }
  }

  clearConversation() {
    this.set(this.workspace, undefined, true);
  }

  private isDeleting(id: string) {
    if (!this.deletions.size) return false;
    for (
      let current: string | null = id;
      current;
      current = this.ctx.miniSessions.find(current)?.ownerId ?? null
    ) {
      for (const deletion of this.deletions) if (deletion.has(current)) return true;
    }
    return false;
  }

  private hasWorkspace(workspace: string | null) {
    return workspace === null || !!this.ctx.miniWorkspaces.find(workspace);
  }

  private reconcile = () => {
    const active = this.ctx.miniSessions.find(this.conversation);
    if (active && this.hasWorkspace(active.workspaceId)) {
      this.set(active.workspaceId ?? undefined, active.id);
    } else {
      const workspace = this.workspace && this.ctx.miniWorkspaces.find(this.workspace);
      this.set(workspace ? workspace.id : this.ctx.miniWorkspaces.get()[0]?.id, undefined);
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
    void this.ctx.parallel('selection/changed').catch((error) => this.ctx.logger.error(error));
  }
}

declare module 'mini-harness/cordis' {
  interface Events {
    'selection/changed'(): void;
  }
  interface Context {
    miniSelection: Selection;
  }
}
