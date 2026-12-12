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
