import { useCallback } from 'react';
import type { Context } from 'mini-harness/cordis';
import { onView } from '@mini-harness/ui-runtime/view-events';
import { useViewStore } from '@mini-harness/ui-runtime/use-view-store';
import type { RunProjection, RunProjectionState } from '../run-projection-api.ts';

export function useRunPart<K extends keyof RunProjectionState>(runs: RunProjection, part: K) {
  const subscribe = useCallback(
    (listener: () => void, signal: AbortSignal) => runs.subscribe([part], listener, signal),
    [runs, part],
  );
  return useViewStore(subscribe, () => runs.get()[part]);
}

export function useDraft(ctx: Context) {
  const subscribe = useCallback(
    (listener: () => void, signal: AbortSignal) => onView(ctx, signal, 'composer/changed', listener),
    [ctx],
  );
  return useViewStore(subscribe, () => ctx.miniComposer.draft());
}

export function useSelectedSession(ctx: Context) {
  const { miniSelection, miniSessions } = ctx;
  const subscribe = useCallback(
    (listener: () => void, signal: AbortSignal) => {
      onView(ctx, signal, 'selection/changed', listener);
      miniSessions.subscribe(listener, signal);
    },
    [ctx, miniSessions],
  );
  return useViewStore(subscribe, () => miniSessions.find(miniSelection.activeConversation));
}
