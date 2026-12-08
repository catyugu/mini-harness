import { useLayoutEffect, useRef } from 'react';
import type { SlotRenderer, SlotViewProps } from './api.ts';

export function mountedView(render: SlotRenderer) {
  return function MountedView({ signal }: SlotViewProps) {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
      const controller = new AbortController();
      const lifetime = AbortSignal.any([signal, controller.signal]);
      try {
        const result = render(lifetime);
        const { node, dispose } = 'node' in result ? result : { node: result };
        ref.current!.append(node);
        return () => {
          controller.abort();
          try {
            dispose?.();
          } finally {
            node.remove();
          }
        };
      } catch (error) {
        controller.abort();
        throw error;
      }
    }, [signal]);
    return <div className="slot-portal" ref={ref} />;
  };
}
