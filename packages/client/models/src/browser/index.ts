import type { ModelDirectory } from '@mini-harness/models/providers';

export interface ModelsData {
  getSnapshot(): ModelDirectory;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    miniModels: ModelsData;
  }
}

export interface ModelPickerHandle {
  open(): void;
}
export interface ModelLabelOwner {
  provider: { id: string; name: string };
  model: ModelDirectory['models'][number];
  placement: 'trigger' | 'menu' | 'option';
  selected: boolean;
}
export interface ModelMenuPaneRef {
  key: string;
  title: string;
}
export interface ModelMenuControls {
  locked: boolean;
  dismiss(): void;
  reportFailure(message: string): void;
}
export interface ModelMenuOptions extends ModelMenuControls {
  openPane(pane: ModelMenuPaneRef): void;
}

declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.model.label': { kind: 'single'; scope: 'session-maybe'; props: ModelLabelOwner };
    'conversation.model.options': { kind: 'list'; scope: 'session-maybe'; props: ModelMenuOptions };
    'conversation.model.pane': { kind: 'keyed'; scope: 'session-maybe'; props: ModelMenuControls };
  }
}
