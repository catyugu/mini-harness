import type { ScopeKey } from '@mini-harness/plugin-api/scopes';
import type { WorkspaceRecord } from '../shared/record.ts';

export interface WorkspacePort {
  readonly defaultId: string | undefined;
  list(): WorkspaceRecord[];
  get(id: string): WorkspaceRecord;
  scope(id: string): ScopeKey | undefined;
  resolveRoot(root: string, id: string): string;
  register(path: string, name?: string): WorkspaceRecord;
  rename(id: string, name: string): WorkspaceRecord;
  reorder(ids: string[]): WorkspaceRecord[];
  assertAvailable(id: string): void;
  remove(id: string): Promise<{ removed: string; deleted: string[] }>;
  browse(path: string): {
    path: string;
    parent: string | null;
    directories: { name: string; path: string }[];
  };
}

declare module 'mini-harness/cordis' {
  interface Context {
    harnessWorkspaces: WorkspacePort;
    /** The authoritative session owner removes a reserved workspace's conversations. */
    harnessWorkspaceSessionRemoval: (workspaceId: string) => Promise<string[]>;
  }
  interface Events {
    'workspaces/changed'(): void;
    'workspace/files-changed'(workspaceId: string): void;
  }
}
