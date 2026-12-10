import { useLayoutEffect } from 'react';
import type { Context } from 'mini-harness/cordis';
import { Button, ModalDialog } from '@mini-harness/ui-components';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { PropsLocale, SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import type { ConfirmationOptions } from './api.ts';

interface Confirmation {
  id: number;
  title: LocalizedText;
  message: LocalizedText;
  label: LocalizedText;
  finish(confirmed: boolean): void;
}

function ConfirmDialog({
  request,
  t,
  text,
}: { request: Confirmation } & Pick<PropsLocale<'layout'>, 't' | 'text'>) {
  useLayoutEffect(() => () => request.finish(false), [request]);
  return (
    <ModalDialog
      title={text(request.title)}
      closeLabel={t('close')}
      close={(value) => request.finish(value === 'confirmed')}
    >
      <form className="ui-confirm" method="dialog">
        <p>{text(request.message)}</p>
        <div className="ui-actions">
          <Button type="submit" value="cancelled" variant="quiet" data-initial-focus>
            {t('cancel')}
          </Button>
          <Button type="submit" value="confirmed" variant="danger">
            {text(request.label)}
          </Button>
        </div>
      </form>
    </ModalDialog>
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
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        ctx.logger.error(error);
      }
    }
  }
  const View = ctx.miniSlots.bind(
    (_owner: SlotViewProps) => ({ hooks: { confirmations: { getSnapshot: read, subscribe } } }),
    function Confirmations({ useConfirmations, t, text }) {
      return useConfirmations((value) => value).map((request) => (
        <ConfirmDialog key={request.id} request={request} t={t} text={text} />
      ));
    },
    'layout',
  );
  ctx.miniSlots.register('dialog.root', View, { key: 'confirmation' });

  return (
    message: LocalizedText,
    {
      signal,
      title = { en: 'Confirm deletion', zh: '确认删除' },
      confirmLabel = { en: 'Delete', zh: '删除' },
    }: ConfirmationOptions,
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
