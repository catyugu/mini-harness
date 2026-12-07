import { button } from './button.ts';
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

export function dialog(title: string, content: HTMLElement) {
  const node = fromMarkup<HTMLDialogElement>(`<dialog class="ui-dialog">
    <header class="ui-dialog-header"><h2></h2><button type="button" class="icon-button"></button></header>
    <div class="ui-dialog-body"></div>
  </dialog>`);
  node.setAttribute('aria-label', title);
  required(node.querySelector('h2')).textContent = title;
  const close = required(node.querySelector('button'));
  close.append(icon('close'));
  close.setAttribute('aria-label', 'Close ' + title.toLowerCase());
  close.onclick = () => node.close();
  required(node.querySelector('.ui-dialog-body')).append(content);
  closeOnBackdrop(node);
  return node;
}

/** One accessible, app-styled confirmation instead of platform-specific window.confirm(). */
export function confirmAction(
  message: string,
  options: { title?: string; confirmLabel?: string; signal?: AbortSignal } = {},
): Promise<boolean> {
  if (options.signal?.aborted) return Promise.resolve(false);
  const actions = document.createElement('form');
  actions.className = 'ui-confirm';
  actions.method = 'dialog';
  const text = document.createElement('p');
  text.textContent = message;
  const row = document.createElement('div');
  row.className = 'ui-actions';
  const cancel = button('Cancel', 'quiet');
  const confirm = button(options.confirmLabel ?? 'Delete', 'danger');
  confirm.type = 'submit';
  confirm.value = 'confirmed';
  cancel.onclick = () => modal.close();
  row.append(cancel, confirm);
  actions.append(text, row);
  const modal = dialog(options.title ?? 'Confirm deletion', actions);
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
