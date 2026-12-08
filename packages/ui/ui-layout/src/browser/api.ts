import type { ComponentType } from 'react';

export interface RightTab<T> {
  owner: string;
  key: string;
  data: T;
  signal?: AbortSignal;
}

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface RightTabType<T> {
  title(data: T): string;
  /** Opt in to restoration. Return undefined for transient or invalid resources. */
  persistence?: {
    save(data: T): JsonValue | undefined;
    restore(data: JsonValue, scope: string): T | undefined;
  };
  create(data: T, scope: string, signal: AbortSignal): HTMLElement;
}

export interface RightPanelEntry {
  title: string;
  icon: string;
  description: string;
  order?: number;
  open(scope: string): void;
}

/** Layout owns tab state while the registered type owns its payload and view. */
export interface RightTabsPort {
  register<T>(type: string, definition: RightTabType<T>): { open(tab: RightTab<T>): void };
  contribute(id: string, entry: RightPanelEntry): void;
  inspect(title: string, node: HTMLElement, signal: AbortSignal): void;
}

export interface PageContribution {
  title: string;
  content: HTMLElement;
  order?: number;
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
    miniHeader: { setTitle(title: string): void };
    miniPages: {
      open(id?: string): void;
      register(id: string, node: HTMLElement, trigger?: HTMLButtonElement): () => void;
      contribute(id: string, entry: PageContribution): () => void;
    };
    miniTabs: RightTabsPort & {
      selectScope(id?: string): void;
      prune(owners: ReadonlySet<string>): void;
    };
    miniDialogs: {
      create<T>(
        title: string,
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
    'header.actions': { kind: 'list' };
    'header.context': { kind: 'list' };
    'app.body': { kind: 'single' };
    'dialog.root': { kind: 'list' };
  }
}
