export interface WorkspaceView {
  workspaceId: string;
  sessionId?: string;
}
declare module 'mini-harness/cordis' {
  interface Context {
    miniFileTree: { open(path: string, scope: WorkspaceView): void };
  }
}
