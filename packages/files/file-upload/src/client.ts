export interface TransferRequest {
  readonly url: string;
  readonly headers: ReadonlyArray<readonly [string, string]>;
  readonly file: File;
}

export type TransferUpdate =
  | { type: 'progress'; sent: number }
  | { type: 'ready' }
  | { type: 'failed'; error: string };

const transferWorker = new URL('./browser/worker.js', import.meta.url);
const concurrency = 3;
type Update = TransferUpdate | { type: 'sending' };

/** Each request runs in its own worker until it finishes or its lifetime ends. */
export function transferQueue(owner: AbortSignal) {
  const pending = new Set<() => void>();
  const active = new Set<Worker>();
  function schedule() {
    while (!owner.aborted && pending.size && active.size < concurrency) {
      const next = pending.values().next().value!;
      pending.delete(next);
      next();
    }
  }

  return (request: TransferRequest, signal: AbortSignal, update: (event: Update) => void) => {
    const lifetime = AbortSignal.any([owner, signal]);
    if (lifetime.aborted) return;
    let worker: Worker | undefined;
    function stop() {
      lifetime.removeEventListener('abort', stop);
      pending.delete(start);
      if (worker) {
        active.delete(worker);
        worker.terminate();
        worker = undefined;
      }
      queueMicrotask(schedule);
    }
    function finish(event: TransferUpdate) {
      stop();
      update(event);
    }
    function start() {
      try {
        worker = new Worker(transferWorker, {
          type: 'module',
        });
        active.add(worker);
        worker.onmessage = ({ data }: MessageEvent<TransferUpdate>) => {
          if (worker) (data.type === 'progress' ? update : finish)(data);
        };
        worker.onerror = ({ message }) => {
          if (worker) finish({ type: 'failed', error: message || 'Could not start the upload worker' });
        };
        worker.postMessage(request);
        update({ type: 'sending' });
      } catch (error) {
        finish({ type: 'failed', error: String(error) });
      }
    }
    lifetime.addEventListener('abort', stop, { once: true });
    pending.add(start);
    queueMicrotask(schedule);
  };
}
