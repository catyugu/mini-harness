import type { WorkspaceRecord } from '../index.ts';
import type { OutputOf } from '@mini-harness/transport/endpoint';
import type { workspaceRemote } from '../index.ts';

export type DirectoryListing = OutputOf<typeof workspaceRemote.endpoints.directories>;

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
