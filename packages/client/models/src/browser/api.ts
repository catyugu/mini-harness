import type { ModelDirectory } from '@mini-harness/models/providers';

export interface ModelsData {
  getSnapshot(): ModelDirectory;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniModels: ModelsData;
  }
}

export interface ModelPickerHandle {
  open(): void;
}
export interface ModelPickerProps {
  choice: import('@mini-harness/llm/vocabulary').ModelChoice | null;
  select(model: import('@mini-harness/llm/vocabulary').ModelChoice): void;
  clear?(): void;
  emptyLabel?: string;
  label?: string;
  variant?: 'quiet' | 'secondary';
  ref?: import('react').Ref<ModelPickerHandle>;
}
declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotFactoryMap {
    'models.picker': {
      props: ModelPickerProps;
      slots: { label: { text: string } };
    };
  }
}
