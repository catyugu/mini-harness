import { createContext, createElement, useContext, useLayoutEffect, useMemo, useState } from 'react';
import type {
  LocaleFace,
  PropsRenderSlots,
  PropsRenderFactorySlots,
  SessionAreaProps,
} from '../index.ts';
import type { SlotView } from './composition-types.ts';

export const SessionScope = createContext<string | undefined>(undefined);

/** An explicit target establishes an independent area; omission inherits its surrounding session. */
export function SessionProvider(props: SessionAreaProps) {
  const inherited = useContext(SessionScope);
  const session = Object.hasOwn(props, 'session') ? props.session : inherited;
  return createElement(SessionScope, { value: session }, props.children);
}

export const ViewScope = createContext<
  | (PropsRenderSlots &
      PropsRenderFactorySlots & {
        signal: AbortSignal;
        locale: LocaleFace | undefined;
        props: Readonly<Record<string, unknown>>;
        registration: Pick<SlotView, 'id' | 'slots' | 'signal' | 'registrant' | 'children'>;
      })
  | undefined
>(undefined);

/** Only a committed occurrence owns a lifetime; discarded renders acquire no resources. */
export function useViewSignal(...parents: (AbortSignal | undefined)[]) {
  const [signal, setSignal] = useState<AbortSignal>();
  const parent = useMemo(() => parents.filter((value) => value !== undefined), parents);
  useLayoutEffect(() => {
    const lifetime = new AbortController();
    setSignal(AbortSignal.any([lifetime.signal, ...parent]));
    return () => lifetime.abort();
  }, [parent]);
  return signal;
}
