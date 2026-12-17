import type { ModelDirectory } from './shared.ts';

export interface ModelsData {
  getSnapshot(): ModelDirectory;
  subscribe(listener: () => void): () => void;
}

declare module '@mini-harness/cordis' {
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

declare module '@mini-harness/ui-slots' {
  interface SlotMap {
    'conversation.model.label': { kind: 'single'; scope: 'optional-resource'; props: ModelLabelOwner };
    'conversation.model.options': { kind: 'list'; scope: 'optional-resource'; props: ModelMenuOptions };
    'conversation.model.pane': { kind: 'keyed'; scope: 'optional-resource'; props: ModelMenuControls };
  }
}
