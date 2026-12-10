import type { Context } from 'mini-harness/cordis';

const workspaceKey = 'mini-harness-workspace';
const sessionKey = 'mini-harness-active';

export interface SelectionState {
  workspaceId: string | undefined;
  sessionId: string | undefined;
}

export class Selection {
  private current: Readonly<SelectionState> = {
    workspaceId: localStorage.getItem(workspaceKey) ?? undefined,
    sessionId: undefined,
  };
  private visit = new AbortController();
  private readonly deletions = new Set<ReadonlySet<string>>();

  constructor(private readonly ctx: Context) {
    const { miniSessions: sessions, miniWorkspaces: workspaces } = ctx;
    const remembered = sessionStorage.getItem(sessionKey);
    this.reconcile();
    const available = sessions.getSnapshot().filter(({ workspaceId }) => this.hasWorkspace(workspaceId));
    const initial =
      available.find(({ id }) => id === remembered) ??
      available.find(({ ownerId, workspaceId }) => !ownerId && workspaceId === this.current.workspaceId) ??
      available.find(({ ownerId, workspaceId }) => !ownerId && workspaceId === null);
    if (initial) this.set(initial.workspaceId ?? undefined, initial.id);
    else sessionStorage.removeItem(sessionKey);

    ctx.effect(() => sessions.subscribe(this.reconcile));
    ctx.effect(() => workspaces.subscribe(this.reconcile));
    ctx.effect(() => () => this.visit.abort());
  }

  getSnapshot = () => this.current;

  subscribe = (listener: () => void) => this.ctx.on('selection/changed', listener);

  get selectedWorkspace() {
    return this.current.workspaceId;
  }

  get activeConversation() {
    return this.current.sessionId;
  }

  get signal() {
    return this.visit.signal;
  }

  scope() {
    return this.current.workspaceId
      ? { workspaceId: this.current.workspaceId, sessionId: this.current.sessionId }
      : undefined;
  }

  selectWorkspace(id: string) {
    if (!this.ctx.miniWorkspaces.find(id)) throw new Error('Workspace not found');
    if (this.current.workspaceId !== id) this.set(id, undefined);
  }

  selectConversation(id: string) {
    const session = this.ctx.miniSessions.find(id);
    if (!session || !this.hasWorkspace(session.workspaceId)) throw new Error('Conversation not found');
    if (!this.isDeleting(id)) this.set(session.workspaceId ?? undefined, id);
  }

  async removeConversations(ids: string[]) {
    const deletion = new Set(ids);
    this.deletions.add(deletion);
    if (this.current.sessionId && this.isDeleting(this.current.sessionId)) this.clearConversation();
    try {
      await this.ctx.miniSessions.remove(ids);
    } finally {
      this.deletions.delete(deletion);
    }
  }

  clearConversation() {
    this.set(this.current.workspaceId, undefined, true);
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
    const active = this.ctx.miniSessions.find(this.current.sessionId);
    if (active && this.hasWorkspace(active.workspaceId)) {
      this.set(active.workspaceId ?? undefined, active.id);
    } else {
      const workspace = this.current.workspaceId && this.ctx.miniWorkspaces.find(this.current.workspaceId);
      this.set(workspace ? workspace.id : this.ctx.miniWorkspaces.getSnapshot()[0]?.id, undefined);
    }
  };

  private set(workspace: string | undefined, conversation: string | undefined, forceVisit = false) {
    if (!forceVisit && workspace === this.current.workspaceId && conversation === this.current.sessionId)
      return;
    const previous = this.visit;
    this.visit = new AbortController();
    this.current = { workspaceId: workspace, sessionId: conversation };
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
