import type { HTMLAttributes, RefCallback } from 'react';
export type { DirectoryScope } from '@mini-harness/files/tree';

export interface TreeEntry {
  readonly path: string;
  readonly name: string;
  readonly meta?: {
    readonly kind?: 'file' | 'directory' | 'other';
    readonly hidden?: boolean;
    readonly size?: number;
  };
}
export interface TreeDirectoryState {
  readonly loading?: boolean;
  readonly failure?: string;
  readonly truncated?: boolean;
  readonly omitted?: 'hidden' | 'unmatched';
}
/** Controlled data; implied parents, natural ordering and presentation belong to the tree. */
export interface FileTreeInput {
  readonly root: string;
  readonly entries: readonly TreeEntry[];
  readonly expanded: readonly string[];
  readonly directories?: Readonly<Record<string, TreeDirectoryState>>;
  readonly highlight?: string;
  readonly current?: string;
  readonly currentRef?: RefCallback<HTMLElement>;
  onToggle(entry: TreeEntry, expanded: boolean): void;
  onOpen(entry: TreeEntry): void;
  canOpen?(entry: TreeEntry): boolean;
  rowTriggerProps?(
    entry: TreeEntry,
    kind: 'file' | 'directory',
  ): Pick<HTMLAttributes<HTMLButtonElement>, 'onContextMenu' | 'onKeyDown' | 'tabIndex'>;
}
export interface NavigatorOwner {
  readonly workspaceId: string;
  /** A pane identity shared by its navigator and toggle; independent panes never share view choices. */
  readonly pane: string;
}
export interface FileNavigatorInput extends NavigatorOwner {
  readonly path: string;
  readonly active: boolean;
  readonly page?: boolean;
  readonly current?: string;
  onOpen(path: string): void;
  readonly canOpen?: boolean;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'sidebar.right.tab.files.actions': {
      kind: 'list';
      scope: 'session-maybe';
      props: { workspaceId: string; absolutePath: string };
    };
  }
  interface SlotFactoryMap {
    'sidebar.files.tree': {
      scope: 'root';
      props: FileTreeInput;
      slots: { accessory: { scope: 'root'; props: { entry: TreeEntry } } };
    };
    'sidebar.files.navigator': { scope: 'session-maybe'; props: FileNavigatorInput };
    'sidebar.files.navigator.toggle': { scope: 'session-maybe'; props: NavigatorOwner };
  }
}
