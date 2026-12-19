import { selectedSession } from './current.ts';
import { syncWorkspaceTabs } from './tabs.ts';
import type { CurrentSession, SelectionPort, SelectionState } from './client.ts';
import type { Context } from '@mini-harness/cordis';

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
    const blank = this.blankSelection(this.state.workspaceId);
    const available = sessions.getSnapshot().filter(({ workspaceId }) => this.hasWorkspace(workspaceId));
    const initial =
      available.find(({ id }) => id === remembered) ??
      available.find(({ ownerId, workspaceId }) => !ownerId && workspaceId === blank.workspaceId) ??
      available.find(({ ownerId, workspaceId }) => !ownerId && workspaceId === null);
    if (initial) this.commit({ workspaceId: initial.workspaceId ?? undefined, sessionId: initial.id });
    else {
      sessionStorage.removeItem(sessionKey);
      this.commit(blank);
    }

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
    const { workspaceId, sessionId } = this.state;
    return workspaceId ? { workspaceId, sessionId } : undefined;
  }

  selectWorkspace(id: string) {
    if (!this.ctx.miniWorkspaces.find(id)) throw new Error('Workspace not found');
    if (this.state.workspaceId !== id) this.commit({ workspaceId: id, sessionId: undefined });
  }

  selectConversation(id: string) {
    const session = this.ctx.miniSessions.find(id);
    if (!session || !this.hasWorkspace(session.workspaceId)) throw new Error('Conversation not found');
    if (!this.isDeleting(id)) this.commit({ workspaceId: session.workspaceId ?? undefined, sessionId: id });
  }

  async removeConversations(ids: string[]) {
    const deletion = new Set(ids);
    this.deletions.add(deletion);
    if (this.state.sessionId && this.isDeleting(this.state.sessionId))
      this.commit(this.blankSelection(this.state.workspaceId));
    try {
      await this.ctx.miniSessions.remove(ids);
    } finally {
      this.deletions.delete(deletion);
    }
  }

  newConversation(workspaceId = this.state.workspaceId) {
    // Re-entering the same blank visit renews its lifetime, not its stored selection or draft.
    if (!this.commit(this.blankSelection(workspaceId))) this.visitChanged();
  }

  private blankSelection(id: string | undefined): SelectionState {
    const workspaces = this.ctx.miniWorkspaces;
    const workspace = id === undefined ? undefined : workspaces.find(id);
    return { workspaceId: workspace?.id ?? workspaces.getSnapshot()[0]?.id, sessionId: undefined };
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
    this.commit(
      active && this.hasWorkspace(active.workspaceId)
        ? { workspaceId: active.workspaceId ?? undefined, sessionId: active.id }
        : this.blankSelection(this.state.workspaceId),
    );
  };

  private commit(next: SelectionState) {
    const previous = this.state;
    if (previous.workspaceId === next.workspaceId && previous.sessionId === next.sessionId) return false;
    this.state = next;
    if (previous.workspaceId !== next.workspaceId) {
      if (next.workspaceId) localStorage.setItem(workspaceKey, next.workspaceId);
      else localStorage.removeItem(workspaceKey);
    }
    if (previous.sessionId !== next.sessionId) {
      if (next.sessionId) sessionStorage.setItem(sessionKey, next.sessionId);
      else sessionStorage.removeItem(sessionKey);
    }
    this.visitChanged();
    return true;
  }

  private visitChanged() {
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
