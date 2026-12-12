/** Keep sequential keyboard focus inside the active modal container. */
export function trapTab(event: KeyboardEvent, container: HTMLElement) {
  if (event.defaultPrevented || event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey) return;
  const active = container.ownerDocument.activeElement;
  const controls = [
    ...container.querySelectorAll<HTMLElement>(
      'button, a[href], input, select, textarea, summary, [tabindex], [contenteditable]',
    ),
  ]
    .filter(
      (node) =>
        node.tabIndex >= 0 &&
        !node.matches(':disabled') &&
        node.checkVisibility({ visibilityProperty: true }) &&
        !node.closest('[inert]'),
    )
    .sort((a, b) => (a.tabIndex || Infinity) - (b.tabIndex || Infinity));
  const edge = event.shiftKey ? controls[0] : controls.at(-1);
  if (!container.contains(active) || active === container || active === edge || !controls.length) {
    event.preventDefault();
    (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
  }
}

/** Open a native modal and own its DOM listeners until disposal. */
export function openModal(dialog: HTMLDialogElement) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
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
  dialog.addEventListener(
    'pointerdown',
    (event) => {
      startedOutside = outside(event);
    },
    { signal },
  );
  dialog.addEventListener(
    'click',
    (event) => {
      if (startedOutside && outside(event)) dialog.close();
    },
    { signal },
  );
  dialog.addEventListener(
    'keydown',
    (event) => {
      if (event.target instanceof Element && event.target.closest('dialog') === dialog)
        trapTab(event, dialog);
    },
    { signal },
  );
  dialog.showModal();
  dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
  return () => {
    lifetime.abort();
    dialog.close();
  };
}
