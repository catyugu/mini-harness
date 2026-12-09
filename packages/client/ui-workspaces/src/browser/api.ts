import type { WorkspaceRecord } from '@mini-harness/workspaces/record';

export interface DirectoryListing {
  path: string;
  parent: string | null;
  directories: { name: string; path: string }[];
}

export interface WorkspacesData {
  get(): readonly WorkspaceRecord[];
  find(id: string): WorkspaceRecord | undefined;
  subscribe(listener: () => void, signal?: AbortSignal): () => void;
  create(path: string): Promise<WorkspaceRecord>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
  reorder(ids: string[]): Promise<void>;
  browse(path: string, signal: AbortSignal): Promise<DirectoryListing>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniWorkspaces: WorkspacesData;
  }
}
