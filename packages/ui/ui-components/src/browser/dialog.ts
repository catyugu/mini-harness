import { icon } from './icons.ts';
import { fromMarkup, required } from './dom.ts';

export function closeOnBackdrop(dialog: HTMLDialogElement) {
  let startedOutside = false;
  const outside = (event: MouseEvent) => {
    const bounds = dialog.getBoundingClientRect();
    return (
      event.target === dialog &&
      (event.clientX < bounds.left ||
        event.clientX >= bounds.right ||
        event.clientY < bounds.top ||
        event.clientY >= bounds.bottom)
    );
  };
  dialog.addEventListener('pointerdown', (event) => {
    startedOutside = outside(event);
  });
  dialog.addEventListener('click', (event) => {
    if (startedOutside && outside(event)) dialog.close();
  });
}

/** One accessible, app-styled confirmation instead of platform-specific window.confirm(). */
export function confirmAction(
  message: string,
  options: { title?: string; confirmLabel?: string; signal?: AbortSignal } = {},
): Promise<boolean> {
  if (options.signal?.aborted) return Promise.resolve(false);
  const title = options.title ?? 'Confirm deletion';
  const modal = fromMarkup<HTMLDialogElement>(`<dialog class="ui-dialog">
    <header class="ui-dialog-header"><h2></h2><button type="button" class="icon-button"></button></header>
    <div class="ui-dialog-body">
      <form class="ui-confirm" method="dialog"><p></p>
        <div class="ui-actions">
          <button type="button" class="ui-button" data-variant="quiet">Cancel</button>
          <button type="submit" class="ui-button" data-variant="danger" value="confirmed"></button>
        </div>
      </form>
    </div>
  </dialog>`);
  modal.setAttribute('aria-label', title);
  required(modal.querySelector('h2')).textContent = title;
  required(modal.querySelector('p')).textContent = message;
  const [close, cancel, confirm] = modal.querySelectorAll('button');
  close.setAttribute('aria-label', 'Close ' + title.toLowerCase());
  close.append(icon('close'));
  close.onclick = cancel.onclick = () => modal.close();
  confirm.textContent = options.confirmLabel ?? 'Delete';
  closeOnBackdrop(modal);
  document.body.append(modal);
  return new Promise((resolve) => {
    const abort = () => modal.close();
    options.signal?.addEventListener('abort', abort, { once: true });
    modal.addEventListener(
      'close',
      () => {
        options.signal?.removeEventListener('abort', abort);
        resolve(modal.returnValue === 'confirmed');
        modal.remove();
      },
      { once: true },
    );
    modal.showModal();
    cancel.focus();
  });
}
