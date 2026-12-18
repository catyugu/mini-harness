import type { WorkspaceFileScope } from '@mini-harness/workspaces/shared';
import type { OutputOf } from '@mini-harness/transport/shared';
import type { filesRemote } from './index.ts';
import type { ResourceSnapshot } from '@mini-harness/ui-runtime';
type ListedFile = OutputOf<typeof filesRemote.endpoints.tree>[number];
export interface FileEntry extends ListedFile {
  path: string;
}
export interface DirectorySnapshot {
  expanded: ReadonlySet<string>;
  listings: ReadonlyMap<string, ResourceSnapshot<FileEntry[]>>;
}

export interface DirectoryProps extends DirectorySnapshot {
  path: string;
  preview(path: string): void;
  canPreview: boolean;
  toggle(path: string, open: boolean): void;
}

/** The tree opens a directory in the request's workspace and session. */
export interface FileTreePort {
  open(path: string, scope: WorkspaceFileScope): void;
}
declare module '@mini-harness/cordis' {
  interface Context {
    miniFileTree: FileTreePort;
  }
}

declare module '@mini-harness/ui-slots' {
  interface SlotFactoryMap {
    'files.tree': {
      scope: 'root';
      locale: 'files';
      props: DirectoryProps;
      slots: { accessory: { scope: 'root'; props: { entry: FileEntry } } };
    };
  }
}
