import { useLayoutEffect, useRef } from 'react';
import { bindPopover, type FloatingOptions } from './popover.ts';

export function usePopover<P extends HTMLElement = HTMLDivElement>(
  signal: AbortSignal,
  options: FloatingOptions,
) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<P>(null);
  const reveal = useRef<() => void>(null);
  useLayoutEffect(() => {
    const lifetime = new AbortController();
    reveal.current = bindPopover(
      trigger.current!,
      panel.current!,
      AbortSignal.any([signal, lifetime.signal]),
      options,
    );
    return () => {
      lifetime.abort();
      reveal.current = null;
    };
  }, [signal, options]);
  return {
    trigger,
    panel,
    isOpen: () => panel.current?.matches(':popover-open') ?? false,
    hide: () => {
      if (panel.current?.matches(':popover-open')) panel.current.hidePopover();
    },
    show: () => {
      if (!signal.aborted && !panel.current?.matches(':popover-open')) reveal.current?.();
    },
  };
}
