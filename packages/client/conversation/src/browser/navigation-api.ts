import type { SessionSummary } from '@mini-harness/conversation/stream';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';

export interface SessionRowProps {
  sessionId: string;
  title: string;
  workspaceId: string | null;
  active: boolean;
  rename(): void;
  remove(): void;
}
export interface DirectoryBrowserProps {
  path: string;
  onPick(path: string): Promise<void>;
  onCancel(): void;
}
export interface NativeDirectoryBrowserProps extends DirectoryBrowserProps {
  choose(signal: AbortSignal): Promise<string | undefined>;
}
export interface WorkspacePickerProps {
  workspaceId: string | undefined;
  onPick(workspace: WorkspaceRecord): void;
}
export interface WorkspaceNotice {
  message: LocalizedText;
  dismiss(): void;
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
    'sidebar.workspaces.directoryFlow': { kind: 'single'; scope: 'root'; props: DirectoryBrowserProps };
    'conversation.hero.workspace.directoryFlow': {
      kind: 'single';
      scope: 'root';
      props: DirectoryBrowserProps;
    };
    'workspace.picker.directoryFlow': { kind: 'single'; scope: 'root'; props: DirectoryBrowserProps };
    'workspace.toast': { kind: 'keyed'; scope: 'root'; props: WorkspaceNotice };
  }
  interface SlotFactoryMap {
    'workspace.picker': { scope: 'root'; props: WorkspacePickerProps };
    'directory.browser.web': { scope: 'root'; props: DirectoryBrowserProps };
    'directory.browser.dialog': { scope: 'root'; props: DirectoryBrowserProps };
    'directory.browser.native': { scope: 'root'; props: NativeDirectoryBrowserProps };
    'directory.browser': {
      scope: 'root';
      props: DirectoryBrowserProps & { choose?: NativeDirectoryBrowserProps['choose'] };
    };
    'workspace.toast.content': { scope: 'root'; props: WorkspaceNotice };
  }
}

declare module 'mini-harness/cordis' {
  interface Events {
    'workspace/notice'(message: LocalizedText): void;
  }
}
