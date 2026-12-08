import { useLayoutEffect, useSyncExternalStore } from 'react';
import type { Context } from 'mini-harness/cordis';
import { Button } from '@mini-harness/ui-components';
import type { ConfirmationOptions } from './api.ts';
import { DialogFrame } from './dialog-view.tsx';

interface Confirmation {
  id: number;
  title: string;
  message: string;
  label: string;
  finish(confirmed: boolean): void;
}

function ConfirmDialog({ request }: { request: Confirmation }) {
  useLayoutEffect(() => () => request.finish(false), [request]);
  return (
    <DialogFrame title={request.title} open close={(value) => request.finish(value === 'confirmed')}>
      <form className="ui-confirm" method="dialog">
        <p>{request.message}</p>
        <div className="ui-actions">
          <Button type="submit" value="cancelled" variant="quiet" data-initial-focus>
            Cancel
          </Button>
          <Button type="submit" value="confirmed" variant="danger">
            {request.label}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}

export function registerConfirmations(ctx: Context) {
  const lifetime = ctx.fiber.signal;
  let requests: readonly Confirmation[] = [];
  let nextId = 0;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const read = () => requests;
  function publish(next: readonly Confirmation[]) {
    requests = next;
    for (const listener of listeners) listener();
  }
  ctx.miniSlots.register(
    'dialog.root',
    function Confirmations() {
      const current = useSyncExternalStore(subscribe, read);
      return current.map((request) => <ConfirmDialog key={request.id} request={request} />);
    },
    { key: 'confirmation' },
  );

  return (
    message: string,
    { signal, title = 'Confirm deletion', confirmLabel = 'Delete' }: ConfirmationOptions,
  ) => {
    const own = AbortSignal.any([signal, lifetime]);
    if (own.aborted) return Promise.resolve(false);
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const abort = () => request.finish(false);
    const request: Confirmation = {
      id: ++nextId,
      title,
      message,
      label: confirmLabel,
      finish(confirmed) {
        if (!requests.includes(request)) return;
        own.removeEventListener('abort', abort);
        publish(requests.filter((item) => item !== request));
        resolve(confirmed);
      },
    };
    own.addEventListener('abort', abort, { once: true });
    publish([...requests, request]);
    return promise;
  };
}
