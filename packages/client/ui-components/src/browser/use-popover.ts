import { useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { bindPopover, type FloatingOptions } from './popover.ts';

/** One native opening owns its resources, including a same-target reopen. */
export function usePopover<P extends HTMLElement = HTMLDivElement>(
  signal: AbortSignal,
  options: FloatingOptions,
  anchorRef?: RefObject<HTMLElement | null>,
  onClose?: () => void,
) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<P>(null);
  const reveal = useRef<() => void>(null);
  const current = useRef<AbortController>(undefined);
  const sequence = useRef(0);
  const [opening, setOpening] = useState<{
    signal: AbortSignal;
    id: number;
    edge?: 'first' | 'last' | undefined;
  }>();
  const closed = useEffectEvent(() => onClose?.());
  const anchor = anchorRef ?? trigger;
  const { width, maxHeight, align, prefer } = options;
  function retire() {
    current.current?.abort();
    current.current = undefined;
    setOpening(undefined);
  }
  function begin(edge?: 'first' | 'last') {
    retire();
    const controller = new AbortController();
    current.current = controller;
    setOpening({ signal: AbortSignal.any([signal, controller.signal]), id: ++sequence.current, edge });
  }
  function hide() {
    retire();
    if (panel.current?.matches(':popover-open')) panel.current.hidePopover();
  }
  function close() {
    hide();
    anchor.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    const lifetime = new AbortController();
    const active = AbortSignal.any([signal, lifetime.signal]);
    const surface = panel.current!;
    reveal.current = bindPopover(anchor.current!, surface, active, { width, maxHeight, align, prefer });
    surface.addEventListener(
      'beforetoggle',
      (event) => {
        if ((event as ToggleEvent).newState === 'open') {
          if (!current.current) begin();
        } else {
          retire();
          closed();
        }
      },
      { signal: active },
    );
    active.addEventListener('abort', retire, { once: true });
    return () => {
      lifetime.abort();
      reveal.current = null;
    };
  }, [signal, anchor, width, maxHeight, align, prefer]);
  return {
    trigger,
    panel,
    opening,
    hide,
    close,
    isOpen: () => panel.current?.matches(':popover-open') ?? false,
    show: (edge?: 'first' | 'last') => {
      if (signal.aborted || anchor.current?.matches(':disabled')) return;
      begin(edge);
      if (!panel.current?.matches(':popover-open')) reveal.current?.();
    },
  };
}
