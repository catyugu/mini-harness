import { useLayoutEffect } from 'react';
import type { Context } from '@catyugu/mini-harness/cordis';
import { Button, Modal } from '@mini-harness/ui-primitives';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import type { PropsLocale } from '@mini-harness/ui-slots/browser/api';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import type { ConfirmationOptions } from './index.ts';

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
    <Modal
      open
      title={text(request.title)}
      closeLabel={t('close')}
      onClose={() => request.finish(false)}
      description={text(request.message)}
      footer={
        <>
          <Button variant="outline" data-modal-autofocus onClick={() => request.finish(false)}>
            {t('cancel')}
          </Button>
          <Button variant="outline" data-danger onClick={() => request.finish(true)}>
            {text(request.label)}
          </Button>
        </>
      }
    />
  );
}

export function registerConfirmations(ctx: Context) {
  const lifetime = ctx.fiber.signal;
  let requests: readonly Confirmation[] = [];
  let nextId = 0;
  const { subscribe, notify } = createNotifier(lifetime, (error) => ctx.logger.error(error));
  const read = () => requests;
  function publish(next: readonly Confirmation[]) {
    requests = next;
    notify();
  }

  ctx.miniSlots.inject('dialog.root', () =>
    ctx.miniSlots.register(
      {
        name: 'dialog.root',
        id: 'confirmation',
        inject: () => ({ hooks: { confirmations: { getSnapshot: read, subscribe } } }),
        locale: 'layout',
      },
      function Confirmations({ useConfirmations, t, text }) {
        return useConfirmations((value) => value).map((request) => (
          <ConfirmDialog key={request.id} request={request} t={t} text={text} />
        ));
      },
    ),
  );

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
