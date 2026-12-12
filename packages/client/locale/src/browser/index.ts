import type {
  LocaleDictOf,
  LocaleFace,
  LocaleNamespace,
  TranslateNS,
} from '@mini-harness/ui-slots/browser/api';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';

export type LocaleId = 'en' | 'zh';
export interface LocaleSnapshot {
  readonly active: LocaleId;
  readonly revision: number;
}
export interface LocaleService extends LocaleFace {
  getSnapshot(): LocaleSnapshot;
  register<N extends LocaleNamespace>(
    namespace: N,
    dictionaries: Record<LocaleId, LocaleDictOf<N>>,
  ): () => void;
  bind<N extends LocaleNamespace>(namespace: N): TranslateNS<N>;
  resolveText(text: LocalizedText): string;
  setLocale(locale: LocaleId): Promise<void>;
}

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    locale: LocaleService;
  }
  interface Events {
    'locale/change'(snapshot: LocaleSnapshot): void;
  }
}
