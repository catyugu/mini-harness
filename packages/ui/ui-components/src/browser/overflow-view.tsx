import { useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { bindPopover } from './popover.ts';
import { IconButton } from './icon-view.tsx';

function Item({ action, hosts }: { action: ReactElement; hosts: Map<string, HTMLDivElement> }) {
  const [host] = useState(() => {
    const result = document.createElement('div');
    result.className = 'ui-action-item';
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
  const row = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [hosts] = useState(() => new Map<string, HTMLDivElement>());
  const place = useRef<ReturnType<typeof bindOverflow>>(null);
  useLayoutEffect(() => {
    const host = ref.current!;
    const controller = new AbortController();
    const space = spaceFor(host);
    place.current = bindOverflow(
      host,
      row.current!,
      more.current!,
      menu.current!,
      space,
      () => (available ? available(space) : space.clientWidth),
      controller.signal,
    );
    return () => {
      controller.abort();
      place.current = null;
    };
  }, [spaceFor, available]);
  useLayoutEffect(() => {
    place.current?.(actions.map(({ key }) => hosts.get(String(key))!));
  }, [actions, hosts, spaceFor, available]);
  return (
    <>
      <div id={id} className={className ? 'ui-row ' + className : 'ui-row'} ref={ref}>
        <div className="ui-row ui-action-items" ref={row} />
        <IconButton
          name="ellipsis"
          label={label}
          className="ui-action-more"
          ref={more}
          popoverTarget={menuId}
          aria-controls={menuId}
        />
        <div
          id={menuId}
          className="ui-popover ui-action-overflow"
          popover="auto"
          role="region"
          aria-label={label}
          ref={menu}
        />
      </div>
      {actions.map((action) => (
        <Item key={action.key} action={action} hosts={hosts} />
      ))}
    </>
  );
}

function bindOverflow(
  host: HTMLElement,
  row: HTMLElement,
  more: HTMLButtonElement,
  menu: HTMLElement,
  space: HTMLElement,
  available: () => number,
  signal: AbortSignal,
) {
  more.hidden = true;
  more.setAttribute('aria-expanded', 'false');
  bindPopover(more, menu, signal, { align: 'end' });

  let items: readonly HTMLElement[] = [];
  let frame = 0;
  function place(parent: HTMLElement, items: HTMLElement[]) {
    const container = parent as HTMLElement & { moveBefore?(node: HTMLElement, next: Element | null): void };
    items.forEach((node, index) => {
      const next = parent.children[index] ?? null;
      if (next === node) return;
      if (container.moveBefore && node.isConnected && parent.isConnected) container.moveBefore(node, next);
      else parent.insertBefore(node, next);
    });
  }

  function isVisible(node: Element): boolean {
    if (node.hasAttribute('hidden')) return false;
    if (!node.classList.contains('slot-portal')) return true;
    return [...node.children].some(isVisible);
  }

  function render() {
    const visible = items.filter((node) => [...node.children].some(isVisible));
    for (const node of items) {
      const hidden = !visible.includes(node);
      if (node.hidden !== hidden) node.hidden = hidden;
    }
    if (host.hidden !== !visible.length) host.hidden = !visible.length;
    const width = available();
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    const sizes = visible.map((node) => node.getBoundingClientRect().width + gap);
    const total = sizes.reduce((sum, size) => sum + size, -gap);
    let count = visible.length;
    const focused = document.activeElement;
    const wasInGroup = focused instanceof HTMLElement && host.contains(focused);
    if (total > width) {
      if (more.hidden) more.hidden = false;
      const budget = width - more.offsetWidth;
      let used = 0;
      count = 0;
      for (const size of sizes) {
        if (used + size > budget) break;
        used += size;
        count++;
      }
    }
    const overflow = new Set(visible.slice(count));
    place(
      row,
      items.filter((node) => !overflow.has(node)),
    );
    place(menu, [...overflow]);
    if (!overflow.size && menu.matches(':popover-open')) menu.hidePopover();
    if (more.hidden !== !overflow.size) more.hidden = !overflow.size;
    if (wasInGroup && focused instanceof HTMLElement) {
      const hidden = more.hidden && focused === more;
      const inaccessible = menu.contains(focused) && !menu.matches(':popover-open');
      if (hidden) row.querySelector<HTMLElement>('button, a[href], [tabindex]')?.focus();
      else if (inaccessible) more.focus();
      else if (document.activeElement !== focused) focused.focus();
    }
  }

  function schedule() {
    if (frame || signal.aborted) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      render();
    });
  }

  const resize = new ResizeObserver(schedule);
  const visibility = new MutationObserver(schedule);
  signal.addEventListener(
    'abort',
    () => {
      resize.disconnect();
      visibility.disconnect();
      cancelAnimationFrame(frame);
    },
    { once: true },
  );
  resize.observe(space);
  const visibilityOptions = { childList: true, subtree: true, attributeFilter: ['hidden'] };
  visibility.observe(space, visibilityOptions);
  if (!space.contains(host)) visibility.observe(host, visibilityOptions);
  return (nodes: readonly HTMLElement[]) => {
    if (signal.aborted) return;
    for (const node of items) {
      if (nodes.includes(node)) continue;
      resize.unobserve(node);
      node.remove();
    }
    for (const node of nodes) {
      if (items.includes(node)) continue;
      row.append(node);
      resize.observe(node);
    }
    items = nodes;
    schedule();
  };
}
