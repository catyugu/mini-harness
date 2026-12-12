import type { ComponentType, ReactElement, ReactNode } from 'react';
import type { en } from './common.ts';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { Observable } from '@mini-harness/ui-runtime/observable';
export type { Observable } from '@mini-harness/ui-runtime/observable';

/** Plugins declare the data and composition semantics of the positions they own. */
export interface SlotMap {
  'app.root': { kind: 'single'; scope: 'root' };
}
/** Reusable component definitions have occurrence-local component choices, not global child contributions. */
export interface SlotFactoryMap {}
export type FactoryName = keyof SlotFactoryMap & string;
export type FactoryInput<N extends FactoryName> = SlotFactoryMap[N] extends { props: infer P extends object }
  ? P
  : object;
export type FactoryLocalSpecs<N extends FactoryName> = SlotFactoryMap[N] extends { slots: infer S }
  ? S
  : object;
export type LocalProps<N extends FactoryName> = {
  [K in keyof FactoryLocalSpecs<N>]: FactoryLocalSpecs<N>[K] extends { props: infer P extends object }
    ? P
    : object;
};
export type LocalScope<
  N extends FactoryName,
  K extends keyof FactoryLocalSpecs<N>,
> = FactoryLocalSpecs<N>[K] extends { scope: infer S extends SlotScope } ? S : never;
type FactoryKit<N extends FactoryName> = SlotViewProps &
  PropsRenderFactorySlots &
  PropsRenderSlots<SlotFactoryMap[N] extends { children: infer C } ? keyof C & SlotName : never> &
  PropsLocale<SlotFactoryMap[N] extends { locale: infer L extends LocaleNamespace } ? L : never> &
  PropsStore<SlotFactoryMap[N] extends { store: infer S } ? S : never> &
  (SlotFactoryMap[N] extends { inject: infer I extends Injection } ? InjectFace<I> : object);
export type FactoryLocalComponents<N extends FactoryName> = {
  [K in keyof LocalProps<N>]?: ComponentType<LocalProps<N>[K] & FactoryKit<N> & PropsScope<LocalScope<N, K>>>;
};
export type UseFactorySlot<N extends FactoryName> = <K extends keyof LocalProps<N>>(
  name: K,
  fallback: ComponentType<LocalProps<N>[K] & FactoryKit<N> & PropsScope<LocalScope<N, K>>>,
) => ComponentType<LocalProps<N>[K]>;
export type FactoryComponentPropsOf<N extends FactoryName, K extends SlotName = never> = SlotViewProps &
  FactoryInput<N> &
  PropsScope<ScopeOf<N>> &
  PropsRenderSlots<K> &
  PropsRenderFactorySlots & {
    useFactorySlot: UseFactorySlot<N>;
  };

export type SlotName = keyof SlotMap & string;
export type CompositionName = SlotName | FactoryName;
export type SlotKind = 'single' | 'list' | 'keyed' | 'chain' | 'hoc' | 'factory';
export type SlotScope = 'root' | 'session' | 'session-maybe';
export type ScopeOf<N extends CompositionName> = (
  N extends SlotName ? SlotMap[N] : N extends FactoryName ? SlotFactoryMap[N] : never
) extends { scope: infer S extends SlotScope }
  ? S
  : never;
export interface SessionAreaProps {
  session?: string | undefined;
  children: ReactNode;
}
export type PropsScope<S extends SlotScope> = S extends 'session'
  ? { sessionId: string }
  : S extends 'session-maybe'
    ? { sessionId: string | undefined }
    : object;
export type SlotOwnerProps<N extends SlotName> = SlotMap[N] extends { props: infer P extends object }
  ? P
  : object;
export interface SlotViewProps {
  signal: AbortSignal;
}
export type SlotComponentPropsOf<
  N extends SlotName,
  M = unknown,
  K extends SlotName = never,
> = SlotViewProps &
  SlotOwnerProps<N> &
  PropsScope<ScopeOf<N>> &
  PropsRenderSlots<K> &
  PropsRenderFactorySlots &
  (SlotMap[N]['kind'] extends 'chain' ? { matched: M } : object) &
  (SlotMap[N]['kind'] extends 'hoc' ? { children: ReactNode } : object);
export type SlotRenderOwner<N extends SlotName> = Omit<
  SlotOwnerProps<N>,
  'signal' | keyof PropsScope<ScopeOf<N>>
>;
type ChainName = { [N in SlotName]: SlotMap[N]['kind'] extends 'chain' ? N : never }[SlotName];
type OrdinaryName = Exclude<SlotName, ChainName>;
export type SlotMetadata<N extends SlotName> = SlotMap[N] extends { metadata?: infer M } ? M : never;
export type SlotDeclarations = { [K in SlotName]?: { kind: SlotMap[K]['kind']; scope: ScopeOf<K> } };
export interface SlotView<P extends object = SlotViewProps, M = never> {
  id: number;
  key: string;
  signal: AbortSignal;
  children: SlotDeclarations;
  scope: SlotScope;
  slots?: Readonly<Record<string, { scope: SlotScope }>>;
  metadata?: M;
  label?: LocalizedText;
  registrant?: string;
  dispatchKey?: string;
  inject?: (...args: never[]) => Injection;
  locale?: LocaleNamespace;
  store?: StoreDefinition;
  select?(owner: object): unknown;
  View: ComponentType<P>;
}
export interface SlotOutlet<
  P extends object = SlotViewProps & PropsRenderSlots & PropsRenderFactorySlots,
  M = never,
> extends Observable<readonly SlotView<P, M>[]> {
  readonly name: CompositionName;
  readonly kind: SlotKind | undefined;
  readonly scope: SlotScope | undefined;
}
export type SlotOptions<N extends SlotName = SlotName, M = unknown> = {
  children?: SlotDeclarations;
  order?: number;
  /** Lower priority wins within a cell. Equal priorities conflict. */
  priority?: number;
} & Pick<SlotMap[N], 'metadata' & keyof SlotMap[N]> &
  (SlotMap[N]['kind'] extends 'list'
    ? { id: string; label?: LocalizedText }
    : SlotMap[N]['kind'] extends 'keyed'
      ? { key: string }
      : SlotMap[N]['kind'] extends 'chain'
        ? { select(owner: SlotRenderOwner<N>): M | null }
        : SlotMap[N]['kind'] extends 'hoc'
          ? { id: string; key?: string }
          : { key?: string });

export type Store = Observable<unknown> & { readonly actions: object };
export type StoreDefinition = Store | (() => Store);
export type StoreOf<S> = S extends () => infer T ? T : S;
export type PropsStore<S> = [S] extends [never]
  ? object
  : StoreOf<S> extends Observable<infer T> & { readonly actions: infer A }
    ? { useStore: SnapshotSelector<T>; actions: A }
    : object;
type StoreArgs<S> = [S] extends [never]
  ? []
  : StoreOf<S> extends { readonly actions: infer A }
    ? [actions: A]
    : [];
type InjectArgs<S, Scope extends SlotScope> = Scope extends 'root'
  ? StoreArgs<S>
  : Scope extends 'session'
    ? [sessionId: string, ...StoreArgs<S>]
    : [sessionId: string | undefined, ...StoreArgs<S>];
export interface RegistrationProps<
  I extends Injection,
  N extends LocaleNamespace,
  S extends StoreDefinition = never,
  Scope extends SlotScope = 'root',
> {
  inject?: (...args: InjectArgs<S, Scope>) => I;
  locale?: N;
  store?: S;
}

export interface RenderSlotOptions {
  entryKey?: string | readonly string[];
  only?: string;
  signal?: AbortSignal;
  fallback?: ReactNode;
  place?(items: readonly ReactElement[]): ReactNode;
}

export interface ChainRenderOptions {
  fallback?: ReactNode;
  overlay?: boolean;
}

export type RenderSlot<K extends SlotName = SlotName> = <N extends Extract<K, OrdinaryName>>(
  name: N,
  owner: SlotRenderOwner<N>,
  options?: SlotMap[N]['kind'] extends 'hoc'
    ? { entryKey?: string; children?: ReactNode }
    : RenderSlotOptions,
) => ReactNode;

export type RenderSlotChain<K extends SlotName = SlotName> = <N extends Extract<K, ChainName>>(
  name: N,
  owner: SlotRenderOwner<N>,
  options?: ChainRenderOptions,
) => ReactNode;

export type PropsRenderSlots<K extends SlotName = SlotName> = {
  renderSlot: RenderSlot<K>;
  renderSlotChain: RenderSlotChain<K>;
  readonly __renders?: (name: K) => void;
  SessionProvider: ComponentType<SessionAreaProps>;
};

export type FactoryRenderOptions<N extends FactoryName> = Pick<RenderSlotOptions, 'signal' | 'fallback'> & {
  slots?: FactoryLocalComponents<N>;
};
export type RenderFactorySlot = <N extends FactoryName>(
  name: N,
  owner: FactoryInput<N>,
  options?: FactoryRenderOptions<N>,
) => ReactNode;
export interface PropsRenderFactorySlots {
  renderFactorySlot: RenderFactorySlot;
}

export type SnapshotSelector<T> = <S>(select: (snapshot: T) => S) => S;
export interface Injection {
  readonly [key: string]: unknown;
  hooks?: Readonly<Record<string, Observable<unknown>>>;
  keyedHooks?: Readonly<Record<string, (key: never) => Observable<unknown>>>;
}
export type InjectedHooks<H> = {
  [K in keyof H & string as `use${Capitalize<K>}`]: H[K] extends Observable<infer T>
    ? SnapshotSelector<T>
    : never;
};
export type InjectFace<I extends Injection> = Omit<I, 'hooks' | 'keyedHooks'> &
  (I extends { hooks: infer H } ? InjectedHooks<H> : object) &
  (I extends { keyedHooks: infer H }
    ? {
        [K in keyof H & string as `use${Capitalize<K>}`]: H[K] extends (key: infer P) => Observable<infer T>
          ? <S>(key: P, selector: (snapshot: T) => S) => S
          : never;
      }
    : object);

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
export type PropsLocale<N extends LocaleNamespace> = [N] extends [never]
  ? object
  : {
      readonly localeRevision?: number;
      t: TranslateNS<N>;
      text(text: LocalizedText): string;
      formatError(error: unknown): string;
    };

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    miniSlots: {
      declare<N extends SlotName>(
        name: N,
        kind: SlotMap[N]['kind'],
        scope: ScopeOf<N>,
      ): SlotOutlet<SlotComponentPropsOf<N>, SlotMetadata<N>>;
      inject<N extends SlotName>(name: N, callback: () => (() => void) | Iterable<() => void>): () => void;
      outlet<N extends SlotName>(name: N): SlotOutlet<SlotComponentPropsOf<N>, SlotMetadata<N>>;
      register<
        N extends SlotName,
        M = unknown,
        I extends Injection = {},
        L extends LocaleNamespace = never,
        S extends Store = never,
        C extends SlotDeclarations = {},
      >(
        options: { name: N } & SlotOptions<N, M> & { children?: C } & RegistrationProps<I, L, S, ScopeOf<N>>,
        view: ComponentType<
          Omit<SlotComponentPropsOf<N, NoInfer<M>>, keyof PropsRenderSlots> &
            PropsRenderSlots<keyof C & SlotName> &
            PropsScope<ScopeOf<N>> &
            InjectFace<I> &
            PropsLocale<L> &
            PropsStore<S>
        >,
      ): () => void;
      registerFactory<
        N extends FactoryName,
        I extends Injection = {},
        L extends LocaleNamespace = never,
        S extends StoreDefinition = never,
        C extends SlotDeclarations = {},
      >(
        options: {
          name: N;
          scope: ScopeOf<N>;
          children?: C;
          slots?: { [K in keyof LocalProps<N>]: { scope: LocalScope<N, K> } };
        } & RegistrationProps<I, L, S, ScopeOf<N>>,
        view: ComponentType<
          Omit<FactoryComponentPropsOf<N>, keyof PropsRenderSlots> &
            PropsRenderSlots<keyof C & SlotName> &
            PropsScope<ScopeOf<N>> &
            InjectFace<I> &
            PropsLocale<L> &
            PropsStore<S>
        >,
      ): () => void;
      installLocale(locale: LocaleFace): void;
    };
  }
}
