import { useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { overflowActions } from './actions.ts';

function Item({ action, hosts }: { action: ReactElement; hosts: Map<string, HTMLDivElement> }) {
  const [host] = useState(() => {
    const result = document.createElement('div');
    result.className = 'slot-portal';
    return result;
  });
  const key = String(action.key);
  useLayoutEffect(() => {
    hosts.set(key, host);
    return () => {
      hosts.delete(key);
    };
  }, [key, host, hosts]);
  return createPortal(action, host);
}

const ownSpace = (host: HTMLElement) => host;

export function OverflowActions({
  id,
  label,
  actions,
  className,
  spaceFor = ownSpace,
  available,
}: {
  id: string;
  label: string;
  actions: readonly ReactElement[];
  className?: string;
  spaceFor?(host: HTMLElement): HTMLElement;
  available?(space: HTMLElement): number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hosts] = useState(() => new Map<string, HTMLDivElement>());
  const place = useRef<ReturnType<typeof overflowActions>>(null);
  useLayoutEffect(() => {
    const host = ref.current!;
    const controller = new AbortController();
    const space = spaceFor(host);
    place.current = overflowActions(host, label, controller.signal, space, () =>
      available ? available(space) : space.clientWidth,
    );
    return () => {
      controller.abort();
      host.replaceChildren();
      place.current = null;
    };
  }, [label, spaceFor, available]);
  useLayoutEffect(() => {
    place.current?.(actions.map(({ key }) => hosts.get(String(key))!));
  }, [actions, hosts, label, spaceFor, available]);
  return (
    <>
      <div id={id} className={className} ref={ref} />
      {actions.map((action) => (
        <Item key={action.key} action={action} hosts={hosts} />
      ))}
    </>
  );
}
