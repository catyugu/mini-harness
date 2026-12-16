import type { TransferRequest, TransferUpdate } from './worker.ts';

const concurrency = 3;
type Update = TransferUpdate | { type: 'sending' };

/** Queue streaming requests independently of the caller's UI. Returning the cancellation stops a
 * queued request or its worker. A retry enqueues a fresh request. */
export function transferQueue(signal: AbortSignal) {
  const pending = new Set<() => void>();
  const active = new Set<() => void>();
  function schedule() {
    while (!signal.aborted && pending.size && active.size < concurrency) {
      const next = pending.values().next().value!;
      pending.delete(next);
      next();
    }
  }
  signal.addEventListener(
    'abort',
    () => {
      pending.clear();
      for (const cancel of active) cancel();
    },
    { once: true },
  );

  return (request: TransferRequest, update: (event: Update) => void) => {
    let worker: Worker | undefined;
    let cancelled = false;
    function cancel() {
      cancelled = true;
      pending.delete(start);
      active.delete(cancel);
      worker?.terminate();
      queueMicrotask(schedule);
    }
    function start() {
      function finish(event: TransferUpdate) {
        if (cancelled) return;
        cancel();
        update(event);
      }
      try {
        worker = new Worker(import.meta.resolve('@catyugu/mini-harness/file-upload/worker'), {
          type: 'module',
        });
        active.add(cancel);
        worker.onmessage = ({ data }: MessageEvent<TransferUpdate>) => {
          if (cancelled) return;
          if (data.type === 'progress') update(data);
          else finish(data);
        };
        worker.onerror = ({ message }) =>
          finish({ type: 'failed', error: message || 'Could not start the upload worker' });
        worker.postMessage(request);
        update({ type: 'sending' });
      } catch (error) {
        finish({ type: 'failed', error: String(error) });
      }
    }
    if (!signal.aborted) {
      pending.add(start);
      queueMicrotask(schedule);
    }
    return cancel;
  };
}
