import type {} from '@mini-harness/workspaces/client';
import type {} from '@mini-harness/ui-layout';
import { selectedSession } from './current.ts';
import { syncWorkspaceTabs } from './tabs.ts';
import type { CurrentSession } from './client.ts';
import type { Context } from '@mini-harness/cordis';
import type { SelectionPort, SelectionState } from './client.ts';

const workspaceKey = 'mini-harness-workspace';
const sessionKey = 'mini-harness-active';

class Selection implements SelectionPort {
  readonly current: CurrentSession;
  private state: Readonly<SelectionState> = {
    workspaceId: localStorage.getItem(workspaceKey) ?? undefined,
    sessionId: undefined,
  };
  private readonly deletions = new Set<ReadonlySet<string>>();

  constructor(private readonly ctx: Context) {
    const { miniSessions: sessions, miniWorkspaces: workspaces } = ctx;
    const remembered = sessionStorage.getItem(sessionKey);
    this.reconcile();
    const available = sessions.getSnapshot().filter(({ workspaceId }) => this.hasWorkspace(workspaceId));
    const initial =
      available.find(({ id }) => id === remembered) ??
      available.find(({ ownerId, workspaceId }) => !ownerId && workspaceId === this.state.workspaceId) ??
      available.find(({ ownerId, workspaceId }) => !ownerId && workspaceId === null);
    if (initial) this.set(initial.workspaceId ?? undefined, initial.id);
    else sessionStorage.removeItem(sessionKey);

    ctx.effect(() => sessions.subscribe(this.reconcile));
    ctx.effect(() => workspaces.subscribe(this.reconcile));
    this.current = selectedSession(ctx, this);
  }

  getSnapshot = () => this.state;

  subscribe = (listener: () => void) => this.ctx.on('selection/changed', listener);

  get selectedWorkspace() {
    return this.state.workspaceId;
  }

  get activeConversation() {
    return this.state.sessionId;
  }

  scope() {
    return this.state.workspaceId
      ? { workspaceId: this.state.workspaceId, sessionId: this.state.sessionId }
      : undefined;
  }

  selectWorkspace(id: string) {
    if (!this.ctx.miniWorkspaces.find(id)) throw new Error('Workspace not found');
    if (this.state.workspaceId !== id) this.set(id, undefined);
  }

  selectConversation(id: string) {
    const session = this.ctx.miniSessions.find(id);
    if (!session || !this.hasWorkspace(session.workspaceId)) throw new Error('Conversation not found');
    if (!this.isDeleting(id)) this.set(session.workspaceId ?? undefined, id);
  }

  async removeConversations(ids: string[]) {
    const deletion = new Set(ids);
    this.deletions.add(deletion);
    if (this.state.sessionId && this.isDeleting(this.state.sessionId)) this.clearConversation();
    try {
      await this.ctx.miniSessions.remove(ids);
    } finally {
      this.deletions.delete(deletion);
    }
  }

  clearConversation() {
    this.set(this.state.workspaceId, undefined, true);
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
    const active = this.ctx.miniSessions.find(this.state.sessionId);
    if (active && this.hasWorkspace(active.workspaceId)) {
      this.set(active.workspaceId ?? undefined, active.id);
    } else {
      const workspace = this.state.workspaceId && this.ctx.miniWorkspaces.find(this.state.workspaceId);
      this.set(workspace ? workspace.id : this.ctx.miniWorkspaces.getSnapshot()[0]?.id, undefined);
    }
  };

  private set(workspace: string | undefined, conversation: string | undefined, forceVisit = false) {
    if (!forceVisit && workspace === this.state.workspaceId && conversation === this.state.sessionId) return;
    this.state = { workspaceId: workspace, sessionId: conversation };
    if (workspace) localStorage.setItem(workspaceKey, workspace);
    else localStorage.removeItem(workspaceKey);
    if (conversation) sessionStorage.setItem(sessionKey, conversation);
    else sessionStorage.removeItem(sessionKey);
    void this.ctx.parallel('selection/changed').catch((error) => this.ctx.logger.error(error));
  }
}

export default {
  inject: ['miniSessions', 'miniWorkspaces'],
  provide: ['miniSelection'],
  apply(ctx: Context) {
    ctx.provide('miniSelection', new Selection(ctx));
    ctx.inject(['miniTabs'], syncWorkspaceTabs);
  },
};
