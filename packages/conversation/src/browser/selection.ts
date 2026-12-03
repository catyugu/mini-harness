import type { SessionRecord } from '@mini-harness/sessions/identity';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';

export class Selection extends EventTarget {
  selectedWorkspace: string | undefined = localStorage.getItem('mini-harness-workspace') ?? undefined;
  activeConversation: string | undefined;
  private visit = new AbortController();

  get signal() {
    return this.visit.signal;
  }

  dispose() {
    this.visit.abort();
  }

  private beginVisit() {
    this.visit.abort();
    this.visit = new AbortController();
  }

  selectWorkspace(id?: string) {
    if (this.selectedWorkspace !== id) this.beginVisit();
    this.selectedWorkspace = id;
    if (id) localStorage.setItem('mini-harness-workspace', id);
    else localStorage.removeItem('mini-harness-workspace');
  }

  reconcileWorkspace(workspaces: WorkspaceRecord[]) {
    if (
      !(this.activeConversation && this.selectedWorkspace === undefined) &&
      !workspaces.some(({ id }) => id === this.selectedWorkspace)
    )
      this.selectWorkspace(workspaces[0]?.id);
    this.changed();
  }

  initialConversation(sessions: readonly SessionRecord[], workspaces: WorkspaceRecord[]) {
    const remembered = sessionStorage.getItem('mini-harness-active');
    const available = sessions.filter(
      ({ workspaceId }) => workspaceId === null || workspaces.some(({ id }) => id === workspaceId),
    );
    return (
      available.find(({ id }) => id === remembered) ??
      available.find(({ parentId, workspaceId }) => !parentId && workspaceId === this.selectedWorkspace) ??
      available.find(({ parentId, workspaceId }) => !parentId && workspaceId === null)
    );
  }

  scope = () =>
    this.selectedWorkspace
      ? { workspaceId: this.selectedWorkspace, sessionId: this.activeConversation }
      : undefined;

  selectConversation(id: string, workspaceId: string | null, revealWorkspace = true) {
    this.beginVisit();
    this.activeConversation = id;
    this.selectWorkspace(workspaceId ?? undefined);
    sessionStorage.setItem('mini-harness-active', id);
    this.dispatchEvent(new CustomEvent('selection', { detail: revealWorkspace }));
    this.changed();
  }

  clearConversation() {
    this.beginVisit();
    this.activeConversation = undefined;
    sessionStorage.removeItem('mini-harness-active');
    this.changed();
  }

  changed() {
    this.dispatchEvent(new Event('change'));
  }
  subscribe = (listener: () => void, signal: AbortSignal) =>
    this.addEventListener('change', listener, { signal });
}
