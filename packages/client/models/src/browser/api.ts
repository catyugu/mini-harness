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

export interface ModelPickerProps {
  /** Optional named form control used by the owning view's command invoker. */
  name?: string;
  choice: import('@mini-harness/llm/vocabulary').ModelChoice | null;
  select(model: import('@mini-harness/llm/vocabulary').ModelChoice): void;
  clear?(): void;
  emptyLabel?: string;
  label?: string;
  variant?: 'quiet' | 'secondary';
  disabled?: boolean;
}
export interface ModelMenuControls {
  locked: boolean;
  dismiss(): void;
  reportFailure(message: string): void;
}
export interface ModelMenuOptions extends ModelMenuControls {
  openPane(pane: { key: string; title: string }): void;
}
export interface ModelLabelOwner {
  provider: Pick<import('@mini-harness/models/providers').ProviderInfo, 'id' | 'name'>;
  model: import('@mini-harness/llm/vocabulary').ModelSummary;
  placement: 'trigger' | 'menu' | 'option';
  selected: boolean;
}
declare module '@mini-harness/ui-slots/browser/api' {
  interface SlotMap {
    'conversation.input.model': {
      kind: 'single';
      scope: 'session-maybe';
      props: import('@mini-harness/client-conversation/browser/composer-api').InputControlContext;
    };
    'conversation.input.model.options': { kind: 'list'; scope: 'session-maybe'; props: ModelMenuOptions };
    'conversation.input.model.pane': { kind: 'keyed'; scope: 'session-maybe'; props: ModelMenuControls };
    'conversation.input.model.label': { kind: 'single'; scope: 'session-maybe'; props: ModelLabelOwner };
    'settings.models.provider-card': {
      kind: 'keyed';
      scope: 'root';
      props: {
        provider: import('@mini-harness/models/providers').ProviderInfo;
        configured: boolean;
        keyConfigured: boolean;
      };
    };
    'settings.models.sign-in': {
      kind: 'single';
      scope: 'root';
      props: { complete(): void; useApiKey(): void };
    };
    'settings.models.footer': { kind: 'list'; scope: 'root' };
  }
  interface SlotFactoryMap {
    'models.picker': { scope: 'session-maybe'; props: ModelPickerProps };
  }
}
