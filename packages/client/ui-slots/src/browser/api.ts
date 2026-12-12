import type { ComponentType, FunctionComponent, ReactElement, ReactNode } from 'react';
import type { en } from './common.ts';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { Observable } from '@mini-harness/ui-runtime/observable';

/** Plugins declare the data and composition semantics of the positions they own. */
export interface SlotMap {
  'app.root': { kind: 'single' };
}
/** Reusable component definitions have occurrence-local component choices, not global child contributions. */
export interface SlotFactoryMap {}
export type FactoryName = keyof SlotFactoryMap & string;
export type FactoryInput<N extends FactoryName> = SlotFactoryMap[N] extends { props: infer P extends object }
  ? P
  : object;
type LocalProps<N extends FactoryName> = SlotFactoryMap[N] extends { slots: infer S } ? S : object;
export type FactoryLocalComponents<N extends FactoryName> = {
  [K in keyof LocalProps<N>]?: ComponentType<LocalProps<N>[K] & object>;
};
export type UseFactorySlot<N extends FactoryName> = <K extends keyof LocalProps<N>>(
  name: K,
  fallback: ComponentType<LocalProps<N>[K] & object>,
) => ComponentType<LocalProps<N>[K] & object>;
export type FactoryComponentPropsOf<N extends FactoryName> = SlotViewProps &
  FactoryInput<N> &
  PropsRenderSlots &
  PropsRenderFactorySlots & {
    useFactorySlot: UseFactorySlot<N>;
  };

export type SlotName = keyof SlotMap & string;
export type CompositionName = SlotName | FactoryName;
export type SlotKind = 'single' | 'list' | 'keyed' | 'chain' | 'hoc' | 'factory';
export type SlotOwnerProps<N extends SlotName> = SlotMap[N] extends { props: infer P extends object }
  ? P
  : object;
export interface SlotViewProps {
  signal: AbortSignal;
}
export type SlotComponentPropsOf<N extends SlotName, M = unknown> = SlotViewProps &
  SlotOwnerProps<N> &
  PropsRenderSlots &
  PropsRenderFactorySlots &
  (SlotMap[N]['kind'] extends 'chain' ? { matched: M } : object) &
  (SlotMap[N]['kind'] extends 'hoc' ? { children: ReactNode } : object);
export type SlotRenderOwner<N extends SlotName> = Omit<SlotOwnerProps<N>, 'signal'>;
type ChainName = { [N in SlotName]: SlotMap[N]['kind'] extends 'chain' ? N : never }[SlotName];
type OrdinaryName = Exclude<SlotName, ChainName>;
export type SlotMetadata<N extends SlotName> = SlotMap[N] extends { metadata?: infer M } ? M : never;
export type SlotDeclarations = { [K in SlotName]?: { kind: SlotMap[K]['kind'] } };
export interface SlotView<P extends object = SlotViewProps, M = never> {
  id: number;
  key: string;
  signal: AbortSignal;
  children: SlotDeclarations;
  metadata?: M;
  label?: LocalizedText;
  registrant?: string;
  dispatchKey?: string;
  select?(owner: object): unknown;
  View: ComponentType<P>;
}
export interface SlotOutlet<
  P extends object = SlotViewProps & PropsRenderSlots & PropsRenderFactorySlots,
  M = never,
> extends Observable<readonly SlotView<P, M>[]> {
  readonly name: CompositionName;
  readonly kind: SlotKind | undefined;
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

export type RenderSlot = <N extends OrdinaryName>(
  name: N,
  owner: SlotRenderOwner<N>,
  options?: SlotMap[N]['kind'] extends 'hoc'
    ? { entryKey?: string; children?: ReactNode }
    : RenderSlotOptions,
) => ReactNode;

export type RenderSlotChain = <N extends ChainName>(
  name: N,
  owner: SlotRenderOwner<N>,
  options?: ChainRenderOptions,
) => ReactNode;

export interface PropsRenderSlots {
  renderSlot: RenderSlot;
  renderSlotChain: RenderSlotChain;
}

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
      ): SlotOutlet<SlotComponentPropsOf<N>, SlotMetadata<N>>;
      outlet<N extends SlotName>(name: N): SlotOutlet<SlotComponentPropsOf<N>, SlotMetadata<N>>;
      register<N extends SlotName, M = unknown>(
        name: N,
        view: ComponentType<SlotComponentPropsOf<N, NoInfer<M>>>,
        ...options: SlotMap[N]['kind'] extends 'single'
          ? [options?: SlotOptions<N, M>]
          : [options: SlotOptions<N, M>]
      ): () => void;
      registerFactory<N extends FactoryName>(
        name: N,
        view: ComponentType<FactoryComponentPropsOf<N>>,
        options?: { children?: SlotDeclarations },
      ): () => void;
      /** Bindings own injected resources; the second argument supplies the stable view lifetime. */
      bind<P extends object, I extends Injection, N extends LocaleNamespace>(
        inject: (owner: P, viewSignal: AbortSignal) => I,
        View: ComponentType<P & BoundProps<I> & PropsLocale<N> & PropsRenderSlots & PropsRenderFactorySlots>,
        namespace: N,
      ): FunctionComponent<P>;
      installLocale(locale: LocaleFace): void;
    };
  }
}
