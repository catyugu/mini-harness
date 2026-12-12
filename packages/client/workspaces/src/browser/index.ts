import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { OutputOf } from '@mini-harness/transport/endpoint';
import type { workspaceEndpoints } from '@mini-harness/workspaces/endpoints';

export type DirectoryListing = OutputOf<typeof workspaceEndpoints.directories>;

export interface WorkspacesData {
  getSnapshot(): readonly WorkspaceRecord[];
  find(id: string): WorkspaceRecord | undefined;
  subscribe(listener: () => void): () => void;
  create(path: string): Promise<WorkspaceRecord>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
  reorder(ids: string[]): Promise<void>;
  browse(path: string, signal: AbortSignal): Promise<DirectoryListing>;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    miniWorkspaces: WorkspacesData;
  }
}
