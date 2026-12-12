import { createContext, useLayoutEffect, useState } from 'react';
import type { SlotChildren } from '@mini-harness/ui-slots/browser/api';

export const ChildSlots = createContext<{ children: SlotChildren; signal: AbortSignal } | undefined>(
  undefined,
);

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
