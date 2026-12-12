import type {
  FactoryName,
  FactoryLocalSpecs,
  SlotViewProps,
  PropsRenderFactorySlots,
  PropsRenderSlots,
  SlotFactoryMap,
  SlotName,
  PropsLocale,
  LocaleNamespace,
  PropsStore,
  Injection,
  InjectFace,
  SlotMap,
  StoreOf,
  SlotScope,
} from './index.ts';

export type FactoryKit<N extends FactoryName> = SlotViewProps &
  PropsRenderFactorySlots &
  PropsRenderSlots<SlotFactoryMap[N] extends { children: infer C } ? keyof C & SlotName : never> &
  PropsLocale<SlotFactoryMap[N] extends { locale: infer L extends LocaleNamespace } ? L : never> &
  PropsStore<SlotFactoryMap[N] extends { store: infer S } ? S : never> &
  (SlotFactoryMap[N] extends { inject: infer I extends Injection } ? InjectFace<I> : object);

export type ChainName = { [N in SlotName]: SlotMap[N]['kind'] extends 'chain' ? N : never }[SlotName];
export type OrdinaryName = Exclude<SlotName, ChainName>;

type StoreArgs<S> = [S] extends [never]
  ? []
  : StoreOf<S> extends { readonly actions: infer A }
    ? [actions: A]
    : [];
export type InjectArgs<S, Scope extends SlotScope> = Scope extends 'root'
  ? StoreArgs<S>
  : Scope extends 'session'
    ? [sessionId: string, ...StoreArgs<S>]
    : [sessionId: string | undefined, ...StoreArgs<S>];
