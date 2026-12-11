export interface FloatingOptions {
  width?: number | undefined;
  maxHeight?: number | undefined;
  align?: 'start' | 'end' | undefined;
  prefer?: 'above' | 'below' | undefined;
}

/** Native anchors own placement, scrolling and viewport fallback; this owns dismissal and focus. */
export function bindPopover(
  trigger: HTMLElement,
  panel: HTMLElement,
  signal: AbortSignal,
  { width, maxHeight = 520, align = 'start', prefer = 'below' }: FloatingOptions = {},
) {
  trigger.setAttribute('aria-expanded', 'false');
  const block = prefer === 'above' ? 'block-start' : 'block-end';
  const inline = align === 'end' ? 'span-inline-start' : 'span-inline-end';
  panel.style.setProperty('position-area', block + ' ' + inline);
  panel.style.setProperty('--popover-height', maxHeight + 'px');
  if (width !== undefined) panel.style.setProperty('--popover-width', width + 'px');
  const close = () => {
    if (panel.matches(':popover-open')) panel.hidePopover();
  };
  panel.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      close();
      trigger.focus({ preventScroll: true });
    },
    { signal },
  );
  panel.addEventListener(
    'toggle',
    () => trigger.setAttribute('aria-expanded', String(panel.matches(':popover-open'))),
    { signal },
  );
  // An external owner can retire an invoker without changing its geometry.
  // Observe availability only; CSS anchors still own all layout tracking.
  const availability = new MutationObserver(() => {
    if (
      trigger.closest('[inert], [hidden]') ||
      trigger.matches(':disabled') ||
      !trigger.checkVisibility({ visibilityProperty: true })
    )
      close();
  });
  for (let owner: HTMLElement | null = trigger; owner; owner = owner.parentElement)
    availability.observe(owner, {
      attributes: true,
      attributeFilter: ['inert', 'hidden', 'style', 'class', 'disabled'],
    });
  signal.addEventListener(
    'abort',
    () => {
      availability.disconnect();
      close();
      trigger.setAttribute('aria-expanded', 'false');
    },
    { once: true },
  );
  return () => {
    // TS 5.9 predates the implicit-anchor source option.
    const surface = panel as HTMLElement & { showPopover(options: { source: HTMLElement }): void };
    surface.showPopover({ source: trigger });
  };
}
