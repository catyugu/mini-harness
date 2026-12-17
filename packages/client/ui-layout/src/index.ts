import type { SlotOptions } from '@mini-harness/ui-slots';
import type { LocalizedText } from '@mini-harness/localized-text';

export interface RightTab<T> {
  owner: string;
  key: string;
  data: T;
  signal?: AbortSignal;
}

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface RightTabViewProps<T> {
  data: T;
  scope: string;
  signal: AbortSignal;
  active: boolean;
}

export interface RightTabTitleProps<T> {
  data: T;
  title: string;
}

export interface RightTabType<T> {
  title(data: T): LocalizedText;
  /** Opt in to restoration. Return undefined for transient or invalid resources. */
  persistence?: {
    save(data: T): JsonValue | undefined;
    restore(data: JsonValue, scope: string): T | undefined;
  };
}

export interface RightPanelEntry {
  title: LocalizedText;
  iconUrl: string;
  description: LocalizedText;
  order?: number;
  open(scope: string): void;
}

/** Layout owns tab state while the registered type owns its payload and view. */
export interface WorkspaceTabs {
  selectScope(id?: string): void;
  prune(owners: ReadonlySet<string>): void;
}

export interface RightTabsPort {
  register<T>(type: string, definition: RightTabType<T>): { open(tab: RightTab<T>): void };
  contribute(id: string, entry: RightPanelEntry): void;
}

/** Key of the default page in the main outlet. */
export const DEFAULT_PAGE_KEY = '';

export interface ConfirmationOptions {
  signal: AbortSignal;
  title?: LocalizedText;
  confirmLabel?: LocalizedText;
}

export interface PagesPort {
  getSnapshot(): string | undefined;
  subscribe(listener: () => void): () => void;
  open(id?: string): void;
}

declare module '@mini-harness/cordis' {
  interface Events {
    'layout/tab-scope-changed'(): void;
  }
  interface Context {
    miniLayout: { closeDrawer(restore?: boolean): void };
    miniPages: PagesPort;
    miniTabs: RightTabsPort & WorkspaceTabs;
    miniDialogs: {
      confirm(message: LocalizedText, options: ConfirmationOptions): Promise<boolean>;
    };
  }
}

export type MainPageContribution = SlotOptions<'main'> & { name: 'main' };
export type SidebarFooterContribution = SlotOptions<'sidebar.footer'> & { name: 'sidebar.footer' };

declare module '@mini-harness/ui-slots' {
  interface SlotMap {
    'sidebar.primary': { kind: 'list'; scope: 'root' };
    'sidebar.actions': { kind: 'list'; scope: 'root' };
    'sidebar.navigation': { kind: 'list'; scope: 'root' };
    'sidebar.footer': { kind: 'list'; scope: 'root' };
    'header.title': { kind: 'single'; scope: 'root' };
    'header.actions': { kind: 'list'; scope: 'root' };
    'header.context': { kind: 'list'; scope: 'root' };
    main: { kind: 'keyed'; scope: 'root' };
    'dialog.root': { kind: 'list'; scope: 'root' };
    'panel.tab': { kind: 'keyed'; scope: 'root'; props: Omit<RightTabViewProps<unknown>, 'signal'> };
    'panel.tab.title': { kind: 'keyed'; scope: 'root'; props: RightTabTitleProps<unknown> };
  }
}
