import type { Context } from 'mini-harness/cordis';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { Toast } from '@mini-harness/ui-components';
import type { NoticeInput, NoticeHandle } from './api.ts';

/** One frame-wide request survives its originating view; each handle belongs to that request. */
export function registerNotices(ctx: Context) {
  let current: (NoticeInput & NoticeHandle & { id: number }) | undefined;
  let next = 0;
  const holds = new Set<symbol>();
  const { subscribe, notify } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  ctx.provide('miniNotices', {
    show(input: NoticeInput) {
      if (ctx.fiber.signal.aborted || holds.size) return;
      const id = ++next;
      const handle = {
        dismiss() {
          if (current?.id !== id) return;
          current = undefined;
          holds.clear();
          notify();
        },
        keepOpen() {
          if (current?.id !== id) return () => {};
          const token = Symbol();
          holds.add(token);
          return () => {
            holds.delete(token);
          };
        },
      };
      current = { ...input, ...handle, id };
      notify();
      return handle;
    },
  });
  ctx.miniSlots.register(
    'shell.overlay',
    ctx.miniSlots.bind(
      (_owner: Observable<SlotViewProps<'root'>>) => ({
        hooks: { notice: { getSnapshot: () => current, subscribe } },
      }),
      'layout',
    )(function NoticeHost({ useNotice, text, t }) {
      const notice = useNotice((value) => value);
      if (!notice) return null;
      const { code, message, dismiss, keepOpen } = notice;
      return (
        <Slot
          key={notice.id}
          name="shell.quota-notice"
          owner={{ code, message: text(message), dismiss, keepOpen }}
          fallback={
            <Toast
              message={text(message)}
              tone="warning"
              onDone={dismiss}
              actions={[{ label: t('close'), onClick: dismiss }]}
            />
          }
        />
      );
    }),
    { id: 'layout.notice', children: { 'shell.quota-notice': { kind: 'chain', scope: 'root' } } },
  );
}
