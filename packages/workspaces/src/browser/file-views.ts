import { useCallback, useEffect, useRef, useState } from 'react';
import { workspaceRoute } from './route.ts';
import type { Context } from 'mini-harness/cordis';

export interface WorkspaceView {
  workspaceId: string;
  sessionId?: string;
}

export function fileRoute(scope: WorkspaceView, route: string, query: Record<string, string> = {}) {
  const params = new URLSearchParams(query);
  if (scope.sessionId) params.set('sessionId', scope.sessionId);
  return workspaceRoute(scope.workspaceId, route) + '?' + params;
}

export function useFileRead<T>(
  ctx: Context,
  signal: AbortSignal,
  active: boolean,
  fetch: (signal: AbortSignal) => Promise<T>,
  workspace?: string,
) {
  const [snapshot, setSnapshot] = useState<
    | { state: 'loading'; data?: never }
    | { state: 'ready' | 'refreshing'; data: T }
    | { state: 'failed'; error: string; data: T | undefined }
  >({ state: 'loading' });
  const current = useRef<AbortController>(null);
  const refresh = useCallback(() => {
    if (signal.aborted || !active) return;
    current.current?.abort();
    const request = new AbortController();
    current.current = request;
    const lifetime = AbortSignal.any([signal, request.signal]);
    setSnapshot((previous) =>
      previous.data !== undefined ? { state: 'refreshing', data: previous.data } : { state: 'loading' },
    );
    void fetch(lifetime)
      .then((data) => {
        if (!lifetime.aborted) setSnapshot({ state: 'ready', data });
      })
      .catch((error) => {
        if (!lifetime.aborted)
          setSnapshot((previous) => ({
            state: 'failed',
            data: previous.data,
            error: error instanceof Error ? error.message : String(error),
          }));
      });
  }, [fetch, signal, active]);
  useEffect(() => {
    if (!active) return;
    const lifetime = new AbortController();
    const own = AbortSignal.any([signal, lifetime.signal]);
    const release =
      workspace &&
      ctx.miniProjections.register('files', {
        sync(_revision, reconnect, id) {
          if (reconnect || !id || id === workspace) refresh();
        },
      });
    if (workspace) window.addEventListener('focus', refresh, { signal: own });
    refresh();
    return () => {
      lifetime.abort();
      current.current?.abort();
      if (release) release();
    };
  }, [ctx, signal, active, workspace, refresh]);
  return { snapshot, refresh };
}

declare module 'mini-harness/cordis' {
  interface Context {
    miniFileTree: { open(path: string, scope: WorkspaceView): void };
  }
}
