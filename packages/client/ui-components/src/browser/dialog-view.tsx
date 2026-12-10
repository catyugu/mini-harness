import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { IconButton } from './icon-view.tsx';
import { activateModalDialog } from './dialog.ts';

export function ModalDialog({
  title,
  closeLabel,
  close,
  className,
  bodyClassName,
  children,
}: {
  title: string;
  closeLabel: string;
  close(value: string): void;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = ref.current!;
    activateModalDialog(node);
    node.showModal();
    node.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => node.close();
  }, []);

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
        <IconButton name="close" label={closeLabel} onClick={() => ref.current!.close()} />
      </header>
      <div className={bodyClassName ? 'ui-dialog-body ' + bodyClassName : 'ui-dialog-body'}>{children}</div>
    </dialog>
  );
}
