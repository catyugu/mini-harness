import { useLayoutEffect, useRef, type KeyboardEventHandler, type ReactNode, type Ref } from 'react';
import { Button } from './button-view.tsx';
import { trapTab } from './dialog.ts';
import css from './modal.module.css';

type ModalProps = {
  open: boolean;
  onClose(): void;
  title: string;
  children?: ReactNode;
  footer?: ReactNode;
  description?: string;
  className?: string | undefined;
  contentClassName?: string | undefined;
  id?: string;
  ref?: Ref<HTMLDialogElement>;
  onKeyDownCapture?: KeyboardEventHandler<HTMLDialogElement>;
} & ({ headless: true; closeLabel?: never } | { headless?: false; closeLabel: string });

/** Controlled modal presentation; the native top layer owns modality and return focus. */
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  description,
  className,
  contentClassName,
  id,
  ref: forwardedRef,
  onKeyDownCapture,
  headless = false,
  closeLabel,
}: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const startedOutside = useRef(false);
  useLayoutEffect(() => {
    if (!open) return;
    const node = dialog.current!;
    node.showModal();
    node.querySelector<HTMLElement>('[data-modal-autofocus]')?.focus();
    return () => node.close();
  }, [open]);
  if (!open) return null;
  const outside = (event: React.MouseEvent<HTMLDialogElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return (
      event.target === event.currentTarget &&
      (event.clientX < bounds.left ||
        event.clientX >= bounds.right ||
        event.clientY < bounds.top ||
        event.clientY >= bounds.bottom)
    );
  };
  return (
    <dialog
      id={id}
      ref={(node) => {
        dialog.current = node;
        if (typeof forwardedRef === 'function') forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
      }}
      className={[css.dialog, className].filter(Boolean).join(' ')}
      aria-label={title}
      onClose={(event) => {
        if (event.target === event.currentTarget && !event.currentTarget.open) onClose();
      }}
      onPointerDown={(event) => {
        startedOutside.current = outside(event);
      }}
      onClick={(event) => {
        if (startedOutside.current && outside(event)) event.currentTarget.close();
      }}
      onKeyDownCapture={onKeyDownCapture}
      onKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest('dialog') === event.currentTarget)
          trapTab(event.nativeEvent, event.currentTarget);
      }}
    >
      {headless ? (
        children
      ) : (
        <>
          <div className={[css.content, contentClassName].filter(Boolean).join(' ')}>
            <header className={css.header}>
              <h2>{title}</h2>
              <Button size="sm" icon="close" label={closeLabel!} onClick={() => dialog.current!.close()} />
            </header>
            {description && <p className={css.description}>{description}</p>}
            {children !== undefined && <div className={css.body}>{children}</div>}
          </div>
          {footer !== undefined && <footer className={css.footer}>{footer}</footer>}
        </>
      )}
    </dialog>
  );
}
