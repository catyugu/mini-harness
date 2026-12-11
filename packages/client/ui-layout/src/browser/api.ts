import type { ComponentType } from 'react';
import type { LocalizedText, PluginIcon } from '@mini-harness/plugin-api/descriptor';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';

export interface RightTab<T> {
  owner: string;
  key: string;
  data: T;
  signal?: AbortSignal;
}

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface RightTabViewProps<T> extends SlotViewProps<'session-maybe'> {
  data: T;
  workspaceId: string;
  active: boolean;
}

export interface RightTabType<T> {
  title(data: T): LocalizedText;
  /** Opt in to restoration. Return undefined for transient or invalid resources. */
  persistence?: {
    save(data: T): JsonValue | undefined;
    restore(data: JsonValue, scope: string): T | undefined;
  };
}

export interface PanelMetadata {
  title: LocalizedText;
  label?: LocalizedText;
  icon?: PluginIcon;
}

/** Layout owns tab state while the registered type owns its payload and view. */
export interface RightTabsPort {
  register<T>(type: string, definition: RightTabType<T>): { open(tab: RightTab<T>): void };
}

export type PageViewProps = SlotViewProps<'root'>;

export interface ConfirmationOptions {
  signal: AbortSignal;
  title?: LocalizedText;
  confirmLabel?: LocalizedText;
}

export interface DialogViewProps<T> extends SlotViewProps<'root'> {
  data: T;
  close(): void;
}

export interface SidebarProps {
  wide: boolean;
}
export interface PanelIconProps {
  size: number;
  active: boolean;
}
export interface PanelTrailingProps extends SidebarProps {
  active: boolean;
}
export interface GuideProps {
  workspaceId: string;
}
export interface TabMenuProps extends GuideProps {
  id: string;
  type: string;
  data: unknown;
  close(): void;
  dismiss(): void;
}

declare module 'mini-harness/cordis' {
  interface Events {
    'layout/tab-scope-changed'(): void;
  }
  interface Context {
    miniLayout: { closeDrawer(restore?: boolean): void };
    miniPages: Observable<string | undefined> & {
      open(id?: string): void;
    };
    miniTabs: RightTabsPort & {
      selectScope(workspaceId?: string, sessionId?: string): void;
      prune(owners: ReadonlySet<string>): void;
    };
    miniDialogs: {
      confirm(message: LocalizedText, options: ConfirmationOptions): Promise<boolean>;
      create<T>(
        title: LocalizedText,
        View: ComponentType<DialogViewProps<T>>,
        className?: string,
      ): {
        open(data: T): void;
        close(): void;
        dispose(): void;
      };
    };
  }
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    sidebar: { kind: 'single'; scope: 'root'; props: SidebarProps };
    main: { kind: 'keyed'; scope: 'root' };
    rightbar: { kind: 'single'; scope: 'root' };
    'shell.leading': { kind: 'single'; scope: 'root' };
    'shell.bottom': { kind: 'single'; scope: 'root' };
    'shell.overlay': { kind: 'list'; scope: 'root' };
    'shell.quota-notice': { kind: 'chain'; scope: 'root' };
    'sidebar.brand.mark': { kind: 'single'; scope: 'root'; props: { size: number } };
    'sidebar.brand.name': { kind: 'single'; scope: 'root' };
    'sidebar.toggle.badge': { kind: 'single'; scope: 'root' };
    'sidebar.session': { kind: 'single'; scope: 'root'; props: SidebarProps };
    'sidebar.panellist': { kind: 'list'; scope: 'root'; props: PanelIconProps; metadata: PanelMetadata };
    'sidebar.panellist.trailing': { kind: 'list'; scope: 'root'; props: PanelTrailingProps };
    'sidebar.panellist.actions': {
      kind: 'list';
      scope: 'root';
      props: {
        entries: readonly { id: string; title: LocalizedText; active: boolean; pinned: boolean }[];
        open(id: string): void;
        setPinned(id: string, pinned: boolean): void;
        dismiss(): void;
      };
    };
    'sidebar.workspaces': { kind: 'single'; scope: 'root'; props: SidebarProps & { expandSidebar(): void } };
    'sidebar.settings': { kind: 'single'; scope: 'root'; props: SidebarProps };
    'sidebar.footer.action': { kind: 'list'; scope: 'root'; props: SidebarProps };
    'sidebar.session.action': { kind: 'hoc'; scope: 'root'; props: SidebarProps };
    'rightbar.session': { kind: 'single'; scope: 'session-maybe'; props: GuideProps };
    'sidebar.right.pane.tab': {
      kind: 'keyed';
      scope: 'session-maybe';
      props: Omit<RightTabViewProps<unknown>, keyof SlotViewProps>;
    };
    'sidebar.right.pane.tab.title': {
      kind: 'keyed';
      scope: 'session-maybe';
      props: Omit<RightTabViewProps<unknown>, keyof SlotViewProps>;
    };
    'sidebar.right.tab.guide': { kind: 'chain'; scope: 'session-maybe'; props: GuideProps };
    'sidebar.right.tab.guide.actions': {
      kind: 'list';
      scope: 'root';
      props: GuideProps & {
        entries: readonly { id: string; title: LocalizedText; pinned: boolean }[];
        open(id: string): void;
        setPinned(id: string, pinned: boolean): void;
        dismiss(): void;
      };
    };
    'sidebar.right.tab.guide.entry': {
      kind: 'keyed';
      scope: 'session-maybe';
      props: GuideProps & { open(): void };
      metadata: { title: LocalizedText; description?: LocalizedText; open(workspaceId: string): void };
    };
    'sidebar.right.tab.menu.item': { kind: 'list'; scope: 'session-maybe'; props: TabMenuProps };
  }
  interface SlotFactoryMap {
    'sidebar.panel.icon': { scope: 'root'; props: PanelIconProps & { id: string } };
    'sidebar.panel.trailing': { scope: 'root'; props: PanelTrailingProps & { id: string } };
  }
}
