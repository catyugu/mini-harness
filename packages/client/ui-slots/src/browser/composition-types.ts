import type { ComponentType } from 'react';
import type { LocalizedText } from '@mini-harness/localized-text';
import type { Observable } from '@mini-harness/ui-runtime';
import type {
  SlotViewProps,
  PropsRenderFactorySlots,
  PropsRenderSlots,
  LocaleNamespace,
  Injection,
  SlotScope,
  SlotDeclarations,
  CompositionName,
  SlotKind,
  StoreDefinition,
} from '../index.ts';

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
