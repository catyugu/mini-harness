import type { ComponentType, FunctionComponent, ReactNode } from 'react';
import type { en } from './common.ts';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { Observable } from '@mini-harness/ui-runtime/observable';

/** Each owner declares its slots through the children table of one registration. */
export interface SlotMap {
  root: { kind: 'single'; scope: 'root' };
}
export interface SlotFactoryMap {}
export type SlotName = keyof SlotMap & string;
export type SlotKind = 'single' | 'list' | 'keyed' | 'chain' | 'hoc';
export type SlotNames<K extends SlotKind> = {
  [N in SlotName]: SlotMap[N]['kind'] extends K ? N : never;
}[SlotName];
export type SlotScope = 'root' | 'session' | 'session-maybe';
export type ViewScope = { readonly kind: 'root' } | { readonly kind: 'session'; readonly sessionId: string };
interface ScopeValues {
  root: Extract<ViewScope, { kind: 'root' }>;
  session: Extract<ViewScope, { kind: 'session' }>;
  'session-maybe': ViewScope;
}
export type ViewScopeOf<S extends SlotScope> = ScopeValues[S];
export type SlotOwnerProps<N extends SlotName> = SlotMap[N] extends { props: infer P extends object }
  ? P
  : object;
export type SlotScopeOf<N extends SlotName> = SlotMap[N] extends { scope: infer S extends SlotScope }
  ? S
  : never;
export interface SlotViewProps<S extends SlotScope = SlotScope> {
  signal: AbortSignal;
  scope: ViewScopeOf<S>;
}
export type SlotMetadata<N extends SlotName> = SlotMap[N] extends { metadata: infer M } ? M : undefined;
export type SlotEntryKey<N extends SlotName> = SlotMap[N] extends { keyProps: infer P }
  ? keyof P & string
  : string;
export type SlotSpec<N extends SlotName = SlotName> = {
  kind: SlotMap[N]['kind'];
  scope: SlotScopeOf<N>;
} & (SlotMap[N] extends { keyProps: infer P } ? { keys: readonly (keyof P & string)[] } : object);
export type SlotChildren = { readonly [N in SlotName]?: SlotSpec<N> };
export type SlotSource<S, Scope extends SlotScope = SlotScope> =
  | Observable<S>
  | ((scope: ViewScopeOf<Scope>, signal: AbortSignal) => Observable<S>);
export type SlotKeyProps<N extends SlotName, K extends SlotEntryKey<N>> = SlotMap[N] extends {
  keyProps: infer P;
}
  ? K extends keyof P
    ? P[K]
    : never
  : object;
export type SlotProps<N extends SlotName, K extends SlotEntryKey<N> = SlotEntryKey<N>> = SlotViewProps<
  SlotScopeOf<N>
> &
  SlotOwnerProps<N> &
  SlotKeyProps<N, K>;
export type SlotComponentProps<
  N extends SlotName,
  M = never,
  K extends SlotEntryKey<N> = SlotEntryKey<N>,
> = SlotProps<N, K> &
  (SlotMap[N]['kind'] extends 'chain' ? { matched: M } : object) &
  (SlotMap[N]['kind'] extends 'hoc' ? { children: ReactNode } : object);
type ContributionOptions<N extends SlotName> = {
  children?: SlotChildren;
  /** Higher priority wins; an equal priority in the same contribution cell conflicts. */
  priority?: number;
} & (SlotMap[N] extends { metadata: infer M } ? { metadata: M } : { metadata?: never });
export type ChainSlotOptions<N extends SlotName, S, M> = ContributionOptions<N> & {
  id: string;
  source?: SlotSource<S, SlotScopeOf<N>>;
  select(owner: SlotProps<N>, snapshot: S): M | undefined;
};
export type SlotOptions<
  N extends SlotName,
  K extends SlotEntryKey<N> = SlotEntryKey<N>,
> = ContributionOptions<N> &
  (SlotMap[N]['kind'] extends 'single'
    ? object
    : SlotMap[N]['kind'] extends 'keyed'
      ? { key: K }
      : SlotMap[N]['kind'] extends 'hoc'
        ? { id: string; key?: string; order?: number }
        : { id: string; order?: number });

export interface SlotView<P extends object = SlotViewProps, M = undefined> {
  id: number;
  identity: string;
  key?: string;
  order: number;
  priority: number;
  signal: AbortSignal;
  children: readonly SlotOutlet<SlotViewProps, unknown>[];
  metadata: M;
  View: ComponentType<never>;
  source?: SlotSource<unknown>;
  select?(owner: P, snapshot: unknown): unknown;
}
export interface SlotOutlet<P extends object = SlotViewProps, M = undefined, N extends SlotName = SlotName>
  extends Observable<readonly SlotView<P, M>[]> {
  readonly name: N;
  readonly kind: SlotKind;
  readonly scope: SlotScope;
  readonly signal: AbortSignal;
}

export type FactoryName = keyof SlotFactoryMap & string;
export type FactoryProps<N extends FactoryName> = SlotFactoryMap[N] extends { props: infer P extends object }
  ? P
  : object;
export type FactoryScope<N extends FactoryName> = SlotFactoryMap[N] extends {
  scope: infer S extends SlotScope;
}
  ? S
  : never;
export type FactorySlots<N extends FactoryName> = SlotFactoryMap[N] extends {
  slots: infer S extends Record<string, { scope: SlotScope; props?: object }>;
}
  ? S
  : Record<never, never>;
export type LocalProps<S> = S extends { props: infer P extends object } ? P : object;
export type LocalScope<S> = S extends { scope: infer V extends SlotScope } ? V : never;
export interface OccurrenceProps {
  signal?: AbortSignal;
  scope?: ViewScope;
}
export type FactoryComponents<N extends FactoryName> = {
  [K in keyof FactorySlots<N>]: ComponentType<LocalProps<FactorySlots<N>[K]> & OccurrenceProps>;
};
export type FactoryLocalViews<N extends FactoryName> = {
  [K in keyof FactorySlots<N>]: ComponentType<
    LocalProps<FactorySlots<N>[K]> & SlotViewProps<LocalScope<FactorySlots<N>[K]>>
  >;
};
export type FactoryViewProps<N extends FactoryName> = FactoryProps<N> &
  SlotViewProps<FactoryScope<N>> & {
    components: FactoryComponents<N>;
  };
export type FactoryOptions<N extends FactoryName> = {
  scope: FactoryScope<N>;
  children?: SlotChildren;
  slots: {
    [K in keyof FactorySlots<N>]: {
      scope: LocalScope<FactorySlots<N>[K]>;
      component: FactoryLocalViews<N>[K];
    };
  };
};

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

type BindingCollisions<P, I extends Injection> =
  | Extract<keyof P, keyof BoundProps<I> | keyof PropsLocale<LocaleNamespace>>
  | Extract<keyof BoundProps<I>, keyof SlotViewProps | keyof PropsLocale<LocaleNamespace>>
  | (I extends { hooks: infer H } ? Extract<keyof Omit<I, 'hooks'>, keyof BoundHooks<H>> : never);
export type BindingView<P extends object, I extends Injection, N extends LocaleNamespace> = ComponentType<
  P & BoundProps<I> & PropsLocale<N>
> &
  ([BindingCollisions<P, I>] extends [never] ? unknown : never);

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
      outlet<N extends SlotName>(name: N): SlotOutlet<SlotProps<N>, SlotMetadata<N>, N>;
      register<N extends SlotNames<'chain'>, S, M>(
        name: N,
        view: ComponentType<SlotProps<N> & { matched: M }>,
        options: ChainSlotOptions<N, S, M>,
      ): () => void;
      register<N extends Exclude<SlotName, SlotNames<'chain'>>, K extends SlotEntryKey<N> = SlotEntryKey<N>>(
        name: N,
        view: ComponentType<SlotComponentProps<N, never, NoInfer<K>>>,
        options: SlotOptions<N, K>,
      ): () => void;
      registerFactory<N extends FactoryName>(
        name: N,
        view: ComponentType<FactoryViewProps<N>>,
        options: FactoryOptions<N>,
      ): () => void;
      factory<N extends FactoryName>(
        name: N,
        components?: Partial<FactoryLocalViews<N>>,
      ): FunctionComponent<FactoryProps<N> & OccurrenceProps>;
      /** Injection runs once per committed lifetime; owner publishes committed prop updates. */
      bind<P extends object, I extends Injection, N extends LocaleNamespace>(
        inject: (owner: Observable<P>, viewSignal: AbortSignal) => I,
        View: BindingView<P, I, N>,
        namespace: N,
      ): FunctionComponent<P>;
      installLocale(locale: LocaleFace): void;
    };
  }
}
