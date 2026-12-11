import { createContext, useLayoutEffect, useState, type ComponentType } from 'react';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotKind, SlotName, SlotScope, SlotView, SlotViewProps, ViewScope } from './api.ts';

export interface DeclaredSlot<P extends object, M> extends Observable<readonly SlotView<P, M>[]> {
  readonly name: SlotName;
  readonly kind: SlotKind;
  readonly scope: SlotScope;
  readonly signal: AbortSignal;
}

export interface Composition {
  children: readonly DeclaredSlot<SlotViewProps, unknown>[];
  signal: AbortSignal;
  scope: ViewScope;
}
export interface FactoryDefinition {
  children: readonly DeclaredSlot<SlotViewProps, unknown>[];
  signal: AbortSignal;
  id: number;
  View: ComponentType<never>;
  scope: SlotScope;
  slots: Readonly<Record<string, { scope: SlotScope; component: ComponentType<never> }>>;
}

export const ChildSlots = createContext<Composition | undefined>(undefined);
export const rootScope: ViewScope = { kind: 'root' };

export function resolveScope(kind: SlotScope, scope: ViewScope = rootScope): ViewScope {
  if (kind === 'root') return rootScope;
  if (scope.kind === 'session' && !scope.sessionId)
    throw new Error('A session scope requires a session identity');
  if (scope.kind !== 'root' && scope.kind !== 'session') throw new Error('Invalid view scope');
  if (kind === 'session' && scope.kind !== 'session')
    throw new Error('A session slot requires a session scope');
  return scope;
}

export function scopeKey(scope: ViewScope) {
  if (scope.kind === 'session') return 'session:' + scope.sessionId;
  return 'root';
}

/** Abandoned renders acquire nothing; changing a parent lifetime revokes the committed occurrence. */
export function useViewSignal(...parents: (AbortSignal | undefined)[]) {
  const [signal, setSignal] = useState<AbortSignal>();
  useLayoutEffect(() => {
    const lifetime = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, ...parents.filter((parent) => parent !== undefined)]);
    const cancel = () => setSignal(undefined);
    if (signal.aborted) cancel();
    else {
      signal.addEventListener('abort', cancel, { once: true });
      setSignal(signal);
    }
    return () => {
      signal.removeEventListener('abort', cancel);
      lifetime.abort();
    };
  }, parents);
  return signal;
}
