import type { Context } from 'mini-harness/cordis';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import type { PluginMetadata } from '@mini-harness/plugins/metadata';
import type { PluginInstallTarget, PluginUpdateTarget, PluginOperationProgress } from './api.ts';
import { en, zh } from './locale.ts';

type Request =
  | { kind: 'install'; target: PluginInstallTarget }
  | { kind: 'update'; target: PluginUpdateTarget };
export type OperationState = Request & {
  phase: 'confirm' | 'running' | 'done' | 'failed';
  steps: readonly PluginOperationProgress[];
  error?: unknown;
};

/** One catalogue occurrence owns its confirmed request and consumes its provider's real progress. */
export function createOperations(
  ctx: Context,
  signal: AbortSignal,
  inventory: () => readonly PluginMetadata[],
  refresh: () => Promise<void>,
) {
  let state: OperationState | undefined;
  let pending: AbortController | undefined;
  let provider = ctx.get('miniPluginOperations');
  const { notify, subscribe } = createNotifier(signal, (error) => ctx.logger.error(error));
  const unavailable = { en: en.operationUnavailable, zh: zh.operationUnavailable };
  function publish(next?: OperationState) {
    if (!signal.aborted) {
      state = next;
      notify();
    }
  }
  const stop = ctx.on('internal/service', (name) => {
    if (name !== 'miniPluginOperations') return;
    const next = ctx.get('miniPluginOperations');
    if (next !== provider) {
      provider = next;
      pending?.abort();
      if (state?.phase === 'running' || state?.phase === 'confirm')
        publish({ ...state, phase: 'failed', error: unavailable });
      else notify();
    }
  });
  signal.addEventListener(
    'abort',
    () => {
      stop();
      pending?.abort();
    },
    { once: true },
  );
  function request(input: Request) {
    if (signal.aborted || state?.phase === 'running') return;
    if (!provider?.[input.kind]) return publish({ ...input, phase: 'failed', steps: [], error: unavailable });
    if (
      input.kind === 'update' &&
      !inventory().some((entry) => entry.packageName === input.target.packageName)
    )
      return publish({ ...input, phase: 'failed', steps: [], error: unavailable });
    publish({ ...input, phase: 'confirm', steps: [] });
  }
  return {
    getSnapshot: () => state,
    subscribe,
    availability: {
      getSnapshot: () => Number(Boolean(provider?.install)) + 2 * Number(Boolean(provider?.update)),
      subscribe,
    },
    install: (target: PluginInstallTarget) => request({ kind: 'install', target }),
    update: (target: PluginUpdateTarget) => request({ kind: 'update', target }),
    close() {
      pending?.abort();
      publish();
    },
    async confirm() {
      const request = state;
      if (!request || request.phase !== 'confirm' || signal.aborted) return;
      const authority = provider;
      pending = new AbortController();
      const lifetime = AbortSignal.any([signal, pending.signal]);
      publish({ ...request, phase: 'running' });
      try {
        let progress: AsyncIterable<PluginOperationProgress> | undefined;
        if (request.kind === 'install') progress = authority?.install?.(request.target, lifetime);
        else if (inventory().some((entry) => entry.packageName === request.target.packageName))
          progress = authority?.update?.(request.target, lifetime);
        if (!progress) throw unavailable;
        for await (const step of progress) {
          if (lifetime.aborted) return;
          publish({ ...request, phase: 'running', steps: [...state!.steps, step] });
        }
        if (lifetime.aborted) return;
        await refresh();
        if (!lifetime.aborted) publish({ ...request, phase: 'done', steps: state!.steps });
      } catch (error) {
        if (!lifetime.aborted) publish({ ...request, phase: 'failed', steps: state!.steps, error });
      }
    },
  };
}
