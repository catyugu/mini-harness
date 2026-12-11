const focusable = 'button, a[href], input, select, textarea, summary, [tabindex]';

function trapFocus(dialog: HTMLDialogElement) {
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest('dialog') !== dialog) return;
    const controls = [...dialog.querySelectorAll<HTMLElement>(focusable)].filter(
      (node) =>
        node.tabIndex >= 0 &&
        !node.matches(':disabled') &&
        node.getClientRects().length > 0 &&
        !node.closest('[inert]') &&
        node.closest('dialog') === dialog,
    );
    if (!controls.length) return;
    const first = controls[0]!;
    const last = controls.at(-1)!;
    const current = document.activeElement;
    let next: HTMLElement | undefined;
    if (current === dialog) next = event.shiftKey ? last : first;
    else if (event.shiftKey && current === first) next = last;
    else if (!event.shiftKey && current === last) next = first;
    if (!next) return;
    event.preventDefault();
    next.focus();
  });
}

function closeOnBackdrop(dialog: HTMLDialogElement) {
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

/** Behavior shared by every modal dialog: backdrop dismissal and a contained Tab cycle. */
export function activateModalDialog(dialog: HTMLDialogElement) {
  closeOnBackdrop(dialog);
  trapFocus(dialog);
}
