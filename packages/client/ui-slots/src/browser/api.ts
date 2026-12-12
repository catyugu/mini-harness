import type { ComponentType, ReactElement, ReactNode } from 'react';
import type { en } from './common.ts';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { Observable } from '@mini-harness/ui-runtime/observable';

/** Plugins declare the data and composition semantics of the positions they own. */
export interface SlotMap {
  'app.root': { kind: 'single' };
}
export type SlotName = keyof SlotMap & string;
export type SlotKind = 'single' | 'list' | 'keyed';
export type SlotOwnerProps<N extends SlotName> = SlotMap[N] extends { props: infer P } ? P : object;
export interface SlotViewProps {
  signal: AbortSignal;
}
export type SlotMetadata<N extends SlotName> = SlotMap[N] extends { metadata: infer M } ? M : never;
export type SlotChildren = readonly SlotName[] | (() => readonly SlotName[]);
export interface SlotView<P extends object = SlotViewProps, M = never> {
  id: number;
  key: string;
  signal: AbortSignal;
  children: SlotChildren;
  metadata?: M;
  View: ComponentType<P>;
}
export interface SlotOutlet<P extends object = SlotViewProps, M = never>
  extends Observable<readonly SlotView<P, M>[]> {
  readonly name: SlotName;
  readonly kind: SlotKind | undefined;
}
export type SlotOptions<N extends SlotName = SlotName> = {
  children?: SlotChildren;
  metadata?: SlotMetadata<N>;
  order?: number;
  /** Lower priority wins within a cell. Equal priorities conflict. */
  priority?: number;
} & (SlotMap[N]['kind'] extends 'keyed' ? { key: string } : { key?: string });

export interface RenderSlotOptions {
  entryKey?: string | readonly string[];
  signal?: AbortSignal;
  fallback?: ReactNode;
  place?(items: readonly ReactElement[]): ReactNode;
}

export type RenderSlot = <N extends SlotName>(
  name: N,
  owner: Omit<SlotViewProps & SlotOwnerProps<N>, 'signal'>,
  options?: RenderSlotOptions,
) => ReactNode;

export interface PropsRenderSlots {
  renderSlot: RenderSlot;
}

export type SnapshotSelector<T> = <S>(select: (snapshot: T) => S) => S;
export type ObservableSource<T> = Observable<T> | (() => Observable<T>);
export interface Injection {
  readonly [key: string]: unknown;
  hooks?: Readonly<Record<string, ObservableSource<unknown>>>;
}
export type BoundHooks<H> = {
  [K in keyof H & string as `use${Capitalize<K>}`]: H[K] extends ObservableSource<infer T>
    ? SnapshotSelector<T>
    : never;
};
export type BoundProps<I extends Injection> = Omit<I, 'hooks'> &
  (I extends { hooks: infer H } ? BoundHooks<H> : object);

/** Namespace owners augment this table with their dictionary key union. */
export interface LocaleNamespaceMap {
  common: keyof typeof en;
}
export type LocaleNamespace = keyof LocaleNamespaceMap & string;
export type LocaleDictOf<N extends LocaleNamespace> = Record<LocaleNamespaceMap[N] & string, string>;
export type Translate<K extends string = string> = (
  key: K,
  params?: Readonly<Record<string, string | number>>,
) => string;
export type TranslateNS<N extends LocaleNamespace> = Translate<
  (LocaleNamespaceMap[N] | LocaleNamespaceMap['common']) & string
>;
export interface LocaleFace extends Observable<{ readonly revision: number }> {
  bind<N extends LocaleNamespace>(namespace: N): TranslateNS<N>;
  resolveText(text: LocalizedText): string;
  formatError(error: unknown): string;
}
export interface PropsLocale<N extends LocaleNamespace> {
  readonly localeRevision?: number;
  t: TranslateNS<N>;
  text(text: LocalizedText): string;
  formatError(error: unknown): string;
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniSlots: {
      declare<N extends SlotName>(
        name: N,
        kind: SlotMap[N]['kind'],
      ): SlotOutlet<SlotViewProps & SlotOwnerProps<N>, SlotMetadata<N>>;
      outlet<N extends SlotName>(name: N): SlotOutlet<SlotViewProps & SlotOwnerProps<N>, SlotMetadata<N>>;
      register<N extends SlotName>(
        name: N,
        view: ComponentType<SlotViewProps & SlotOwnerProps<N>>,
        ...options: SlotMap[N]['kind'] extends 'keyed'
          ? [options: SlotOptions<N>]
          : [options?: SlotOptions<N>]
      ): () => void;
      /** Bindings own injected resources; the second argument supplies the stable view lifetime. */
      bind<P extends object, I extends Injection, N extends LocaleNamespace>(
        inject: (owner: P, viewSignal: AbortSignal) => I,
        View: ComponentType<P & BoundProps<I> & PropsLocale<N> & PropsRenderSlots>,
        namespace: N,
        children?: SlotChildren,
      ): ComponentType<P>;
      installLocale(locale: LocaleFace): void;
    };
  }
}
