import { createContext, useLayoutEffect, useState } from 'react';
import type { PropsRenderSlots, PropsRenderFactorySlots } from '@mini-harness/ui-slots/browser/api';

export const ViewScope = createContext<
  (PropsRenderSlots & PropsRenderFactorySlots & { signal: AbortSignal }) | undefined
>(undefined);

/** Renderer call sites provide a fixed set of parent lifetimes. Abandoned renders own no work. */
export function useViewSignal(...parents: (AbortSignal | undefined)[]) {
  const [signal, setSignal] = useState<AbortSignal>();
  useLayoutEffect(() => {
    const lifetime = new AbortController();
    setSignal(AbortSignal.any([lifetime.signal, ...parents.filter((parent) => parent !== undefined)]));
    return () => lifetime.abort();
  }, parents);
  return signal;
}
