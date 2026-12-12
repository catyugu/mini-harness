import type { ComponentType, FunctionComponent } from 'react';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';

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
  /** The title seat may be replaced separately from the tab body. */
  Title?: FunctionComponent<RightTabTitleProps<T> & { signal: AbortSignal }>;
  /** Opt in to restoration. Return undefined for transient or invalid resources. */
  persistence?: {
    save(data: T): JsonValue | undefined;
    restore(data: JsonValue, scope: string): T | undefined;
  };
  View: FunctionComponent<RightTabViewProps<T>>;
}

export interface RightPanelEntry {
  title: LocalizedText;
  icon: string;
  description: LocalizedText;
  order?: number;
  open(scope: string): void;
}

/** Layout owns tab state while the registered type owns its payload and view. */
export interface RightTabsPort {
  register<T>(type: string, definition: RightTabType<T>): { open(tab: RightTab<T>): void };
  contribute(id: string, entry: RightPanelEntry): void;
}

export interface PageViewProps {
  signal: AbortSignal;
}

/** The `main` key rendered when no page is open; the conversation contribution registers under it. */
export const MAIN_CONVERSATION_KEY = '';

export interface PageContribution {
  title: LocalizedText;
  View: ComponentType<PageViewProps>;
  order?: number;
}

export interface ConfirmationOptions {
  signal: AbortSignal;
  title?: LocalizedText;
  confirmLabel?: LocalizedText;
}

export interface DialogViewProps<T> {
  data: T;
  signal: AbortSignal;
  close(): void;
}

declare module 'mini-harness/cordis' {
  interface Events {
    'layout/tab-scope-changed'(): void;
  }
  interface Context {
    miniLayout: { closeDrawer(restore?: boolean): void };
    miniPages: {
      /** Key of the conversation contribution in the `main` seat, selected when no page is open. */
      readonly mainKey: string;
      getSnapshot(): string | undefined;
      subscribe(listener: () => void): () => void;
      open(id?: string): void;
      register(id: string, View: ComponentType<PageViewProps>): () => void;
      contribute(id: string, entry: PageContribution): () => void;
    };
    miniTabs: RightTabsPort & {
      selectScope(id?: string): void;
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
    'sidebar.primary': { kind: 'list' };
    'sidebar.actions': { kind: 'list' };
    'sidebar.navigation': { kind: 'list' };
    'sidebar.footer': { kind: 'list' };
    'header.title': { kind: 'single' };
    'header.actions': { kind: 'list' };
    'header.context': { kind: 'list' };
    main: { kind: 'keyed'; props: { active: boolean } };
    'dialog.root': { kind: 'list' };
    'panel.tab': { kind: 'keyed'; props: Omit<RightTabViewProps<unknown>, 'signal'> };
    'panel.tab.title': { kind: 'keyed'; props: RightTabTitleProps<unknown> };
  }
}
