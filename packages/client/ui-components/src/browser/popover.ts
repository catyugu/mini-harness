export interface FloatingOptions {
  width?: number;
  maxHeight?: number;
  align?: 'start' | 'end';
  prefer?: 'above' | 'below';
}

/** Position an already visible floating surface relative to its anchor. */
export function positionFloating(anchor: HTMLElement, panel: HTMLElement, options: FloatingOptions = {}) {
  placeFloating(anchor.getBoundingClientRect(), viewportBounds(), panel, options);
}

function viewportBounds() {
  const viewport = window.visualViewport;
  return new DOMRectReadOnly(
    viewport?.offsetLeft ?? 0,
    viewport?.offsetTop ?? 0,
    viewport?.width ?? innerWidth,
    viewport?.height ?? innerHeight,
  );
}

function placeFloating(
  bounds: DOMRectReadOnly,
  { left, top, right, bottom }: DOMRectReadOnly,
  panel: HTMLElement,
  { width, maxHeight = 520, align = 'start', prefer = 'below' }: FloatingOptions,
) {
  const availableWidth = Math.max(0, right - left - 16);
  panel.style.maxWidth = availableWidth + 'px';
  if (width !== undefined) panel.style.width = Math.min(width, availableWidth) + 'px';
  panel.style.maxHeight = Math.max(0, Math.min(maxHeight, bottom - top - 16)) + 'px';
  const above = Math.max(0, bounds.top - top - 14);
  const below = Math.max(0, bottom - bounds.bottom - 14);
  const height = panel.offsetHeight;
  const placeBelow = prefer === 'below' ? height <= below || below >= above : height > above && below > above;
  panel.style.maxHeight = Math.min(maxHeight, placeBelow ? below : above) + 'px';
  const size = panel.getBoundingClientRect();
  const x = align === 'end' ? bounds.right - size.width : bounds.left;
  panel.style.left = Math.max(left + 8, Math.min(x, right - size.width - 8)) + 'px';
  panel.style.top = Math.max(top + 8, placeBelow ? bounds.bottom + 6 : bounds.top - size.height - 6) + 'px';
  panel.style.bottom = 'auto';
}

/** Bind positioning and expanded state to a native popover; callers own its content and actions. */
export function bindPopover(
  trigger: HTMLElement,
  panel: HTMLElement,
  signal: AbortSignal,
  options: FloatingOptions = {},
) {
  trigger.setAttribute('aria-expanded', 'false');
  let frame = 0;
  let previousAnchor: DOMRectReadOnly | undefined;
  let previousViewport: DOMRectReadOnly | undefined;
  let previousPanel: number[] = [];
  const panelSize = () => [panel.offsetWidth, panel.offsetHeight, panel.scrollHeight];
  function sameBounds(previous: DOMRectReadOnly | undefined, current: DOMRectReadOnly) {
    return (
      previous?.x === current.x &&
      previous.y === current.y &&
      previous.width === current.width &&
      previous.height === current.height
    );
  }
  function position() {
    const anchor = trigger.getBoundingClientRect();
    if (
      (!anchor.width && !anchor.height) ||
      trigger.closest('[inert]') ||
      getComputedStyle(trigger).visibility !== 'visible'
    ) {
      panel.hidePopover();
      return false;
    }
    const viewport = viewportBounds();
    if (
      !sameBounds(previousAnchor, anchor) ||
      !sameBounds(previousViewport, viewport) ||
      panelSize().some((size, index) => size !== previousPanel[index])
    ) {
      placeFloating(anchor, viewport, panel, options);
      previousAnchor = anchor;
      previousViewport = viewport;
      // Placement can change the height cap. Compare against the resulting size.
      previousPanel = panelSize();
    }
    return true;
  }
  // Scrolling and sibling layout can move an anchor without resizing it.
  function follow() {
    if (panel.matches(':popover-open') && position()) frame = requestAnimationFrame(follow);
  }
  panel.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      panel.hidePopover();
      trigger.focus({ preventScroll: true });
    },
    { signal },
  );
  panel.addEventListener(
    'toggle',
    () => {
      cancelAnimationFrame(frame);
      const open = panel.matches(':popover-open');
      trigger.setAttribute('aria-expanded', String(open));
      if (open) {
        previousAnchor = undefined;
        follow();
      }
    },
    { signal },
  );
  signal.addEventListener(
    'abort',
    () => {
      cancelAnimationFrame(frame);
      if (panel.matches(':popover-open')) panel.hidePopover();
      trigger.setAttribute('aria-expanded', 'false');
    },
    { once: true },
  );
  return () => {
    // TS 5.9 predates the source option used for native popover nesting and focus.
    const surface = panel as HTMLElement & { showPopover(options: { source: HTMLElement }): void };
    surface.showPopover({ source: trigger });
    if (panel.matches(':popover-open')) {
      previousAnchor = undefined;
      position();
    }
  };
}
