import type { ComponentType } from 'react';
import type { LocalizedText } from '@mini-harness/platform/presentation';
import type { Observable } from '@mini-harness/ui-runtime';
import type {
  FactoryName,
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
  SlotDeclarations,
  CompositionName,
  SlotKind,
  StoreDefinition,
} from '../index.ts';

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
