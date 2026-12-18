import type { FileView } from '@mini-harness/file-access';
import type { ScopeKey } from '@mini-harness/scopes';
import type { WorkspaceRecord } from './shared/endpoints.ts';

export interface WorkspacePort {
  readonly defaultId: string | undefined;
  list(): WorkspaceRecord[];
  get(id: string): WorkspaceRecord;
  scope(id: string): ScopeKey | undefined;
  resolveRoot(root: string, id: string): string;
  /** Resolve file access inside the selected workspace/session scope for this caller. */
  files(id: string, session: string | null, signal: AbortSignal): Promise<{ files: FileView; root: string }>;
  register(path: string, name?: string): WorkspaceRecord;
  rename(id: string, name: string): WorkspaceRecord;
  reorder(ids: string[]): WorkspaceRecord[];
  /** Keep the workspace registered through a synchronous resource publication. */
  retain(id: string): Disposable;
  remove(id: string): Promise<{ removed: string; deleted: string[] }>;
  browse(path: string): {
    path: string;
    parent: string | null;
    directories: { name: string; path: string }[];
  };
}

declare module '@mini-harness/cordis' {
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

export { WorkspaceFileInput, workspaceRemote, type WorkspaceRecord } from './shared/endpoints.ts';
export { isCanonicalWorkspacePath, normalizeWorkspacePath } from './shared/path.ts';
export { extension, codeExtensions } from './shared/file-type.ts';

/** A path is interpreted against the same workspace and optional session on every hop. */
export interface WorkspaceFileScope {
  workspaceId: string;
  sessionId?: string | undefined;
}
export interface WorkspaceFilePath extends WorkspaceFileScope {
  path: string;
}

/** Route inputs omit the optional session only when the path was originally unscoped. */
export function workspaceFileInput({ workspaceId: id, sessionId, path }: WorkspaceFilePath) {
  return { id, path, ...(sessionId === undefined ? {} : { sessionId }) };
}
