import type { ComponentType } from 'react';
import { Service, type Context } from 'mini-harness/cordis';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { ModalDialog } from '@mini-harness/ui-components';
import type { DialogViewProps } from './api.ts';
import { registerConfirmations } from './confirmation.tsx';

export function createDialogs(ctx: Context) {
  let nextDialog = 0;
  return Service.track({
    confirm: registerConfirmations(ctx),
    create<T>(title: LocalizedText, View: ComponentType<DialogViewProps<T>>, className?: string) {
      const caller = Service.caller(this);
      const registration = new AbortController();
      const { subscribe, notify } = createNotifier(registration.signal, (error) => ctx.logger.error(error));
      let request: { data: T; lifetime: AbortController; id: number } | undefined;
      let nextRequest = 0;
      function close() {
        if (!request) return;
        request.lifetime.abort();
        request = undefined;
        notify();
      }
      const Dialog = caller.miniSlots.bind(
        (_owner: Observable<SlotViewProps<'root'>>) => ({
          hooks: { request: { getSnapshot: () => request, subscribe } },
          dismiss: (current: NonNullable<typeof request>) => {
            if (request === current) close();
          },
        }),
        function Dialog({ useRequest, dismiss, t, text }) {
          const current = useRequest((value) => value);
          if (!current) return null;
          return (
            <ModalDialog
              key={current.id}
              title={text(title)}
              closeLabel={t('close')}
              close={() => dismiss(current)}
              {...(className === undefined ? {} : { className })}
            >
              <View
                data={current.data}
                signal={current.lifetime.signal}
                scope={{ kind: 'root' }}
                close={() => dismiss(current)}
              />
            </ModalDialog>
          );
        },
        'layout',
      );
      const release = caller.miniSlots.register('shell.overlay', Dialog, {
        id: 'layout.dialog.' + ++nextDialog,
      });
      const dispose = caller.effect(() => () => {
        close();
        registration.abort();
        release();
      });
      return {
        open(data: T) {
          if (registration.signal.aborted) return;
          request?.lifetime.abort();
          request = { data, lifetime: new AbortController(), id: ++nextRequest };
          notify();
        },
        close,
        dispose,
      };
    },
  });
}
