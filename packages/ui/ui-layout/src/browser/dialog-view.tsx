import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { IconButton, closeOnBackdrop } from '@mini-harness/ui-components';

export function DialogFrame({
  title,
  open,
  close,
  className,
  children,
}: {
  title: string;
  open: boolean;
  close(value: string): void;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = ref.current!;
    closeOnBackdrop(node);
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    const node = ref.current!;
    if (open && !node.open) {
      node.showModal();
      node.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    } else if (!open && node.open) node.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={className ? 'ui-dialog ' + className : 'ui-dialog'}
      aria-label={title}
      onClose={(event) => {
        if (!event.currentTarget.open) close(event.currentTarget.returnValue);
      }}
    >
      <header className="ui-dialog-header">
        <h2>{title}</h2>
        <IconButton
          name="close"
          label={'Close ' + title.toLowerCase()}
          onClick={() => ref.current!.close()}
        />
      </header>
      <div className="ui-dialog-body">{children}</div>
    </dialog>
  );
}
