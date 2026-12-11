import type { SessionSummary } from '@mini-harness/conversation/stream';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { RefObject } from 'react';
import type { DirectoryListing } from '@mini-harness/client-workspaces/browser/api';

export interface SessionRowProps {
  sessionId: string;
  title: string;
  workspaceId: string | null;
  active: boolean;
  rename(): void;
  remove(): void;
}
export interface DirectoryFlowProps {
  open: boolean;
  busy: boolean;
  initialPath?: string | undefined;
  onPicked(path: string): void | Promise<void>;
  onCancel(): void;
  onError(message: string): void;
}
/** The caller authorizes this source; paths never select a different source. */
export interface DirectoryBrowserProps {
  open: boolean;
  busy: boolean;
  initialPath?: string | undefined;
  listDirectory(path: string | undefined, signal: AbortSignal): Promise<DirectoryListing>;
  createDirectory?(path: string, name: string, signal: AbortSignal): Promise<string>;
  onOpen(path: string): void | Promise<void>;
  onClose(): void;
}
export interface NativeDirectoryBrowserProps extends DirectoryFlowProps {
  choose(signal: AbortSignal): Promise<string | undefined>;
}
export interface WorkspacePickerProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  selectedId?: string | undefined;
  onPick(workspace: WorkspaceRecord): void | Promise<void>;
  onClose(): void;
}
export type WorkspaceNotice =
  | { kind: 'exported'; sessionIds: readonly string[] }
  | { kind: 'deleted'; sessionIds: readonly string[] }
  | { kind: 'created'; workspace: WorkspaceRecord }
  | { kind: 'workspace-deleted'; workspace: WorkspaceRecord }
  | { kind: 'failed'; operation: 'export' | 'delete' | 'create'; message: string };
export interface WorkspaceToastProps {
  seq: number;
  message: LocalizedText;
  tone: 'plain' | 'warning' | 'success';
  holdMs?: number | undefined;
  actions?: readonly { label: LocalizedText; onClick(): void }[] | undefined;
  onDone(): void;
}
declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'sidebar.session.row.leading': { kind: 'list'; scope: 'root'; props: { sessionId: string } };
    'sidebar.session.row.trailing': {
      kind: 'list';
      scope: 'root';
      props: { sessionId: string; active: boolean };
    };
    'sidebar.session.row.hover': {
      kind: 'list';
      scope: 'root';
      props: { sessionId: string; summary: SessionSummary };
    };
    'sidebar.workspaces.session.row.action': { kind: 'list'; scope: 'root'; props: SessionRowProps };
    'sidebar.workspaces.session.menu.item': {
      kind: 'list';
      scope: 'root';
      props: SessionRowProps & { dismiss(): void };
    };
    'sidebar.workspaces.directoryFlow': { kind: 'single'; scope: 'root'; props: DirectoryFlowProps };
    'conversation.hero.workspace.directoryFlow': {
      kind: 'single';
      scope: 'root';
      props: DirectoryFlowProps;
    };
    'workspace.picker.directoryFlow': { kind: 'single'; scope: 'root'; props: DirectoryFlowProps };
    'workspace.toast': {
      kind: 'keyed';
      scope: 'root';
      props: { seq: number; dismiss(): void };
      keyProps: { [K in WorkspaceNotice['kind']]: Extract<WorkspaceNotice, { kind: K }> };
    };
  }
  interface SlotFactoryMap {
    'workspace.picker': { scope: 'root'; props: WorkspacePickerProps };
    'directory.browser.web': { scope: 'root'; props: DirectoryFlowProps };
    'directory.browser.dialog': { scope: 'root'; props: DirectoryBrowserProps };
    'directory.browser.native': { scope: 'root'; props: NativeDirectoryBrowserProps };
    'directory.browser': {
      scope: 'root';
      props: DirectoryFlowProps & { choose?: NativeDirectoryBrowserProps['choose'] };
    };
    'workspace.toast.content': { scope: 'root'; props: WorkspaceToastProps };
  }
}

declare module 'mini-harness/cordis' {
  interface Events {
    'workspace/notice'(notice: WorkspaceNotice): void;
  }
}
