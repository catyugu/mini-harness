import type { LocaleFace, LocaleNamespace, LocaleNamespaceMap, TranslateNS } from '@mini-harness/ui-slots';
import type { LocalizedText } from '@mini-harness/localized-text';

export type LocaleDictOf<N extends LocaleNamespace> = Record<LocaleNamespaceMap[N] & string, string>;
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

declare module '@mini-harness/cordis' {
  interface Context {
    locale: LocaleService;
  }
  interface Events {
    'locale/change'(snapshot: LocaleSnapshot): void;
  }
}
