import {
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { bindPopover } from './popover.ts';
import { IconButton } from './icon-view.tsx';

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
  const more = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const focus = useRef<HTMLElement>(null);
  const menuId = useId();
  const [boundary, setBoundary] = useState<number>();
  const overflow = boundary === undefined ? undefined : actions[boundary];

  useLayoutEffect(() => {
    if (!overflow) return;
    const lifetime = new AbortController();
    bindPopover(more.current!, menu.current!, lifetime.signal, { align: 'end' });
    return () => lifetime.abort();
  }, [boundary, overflow?.key]);

  const measure = useEffectEvent((space: HTMLElement, items: readonly HTMLElement[]) => {
    const host = ref.current!;
    const trigger = more.current!;
    const gap = parseFloat(getComputedStyle(host).columnGap) || 0;
    const widths = items.map((item) => item.getBoundingClientRect().width);
    const visible = widths.filter(Boolean);
    const total = visible.reduce((sum, width) => sum + width, Math.max(0, visible.length - 1) * gap);
    const width = available ? available(space) : space.clientWidth;
    let next: number | undefined;
    if (total > width) {
      const budget = width - parseFloat(getComputedStyle(trigger).width);
      let used = 0;
      for (const [index, size] of widths.entries()) {
        if (!size) continue;
        used += size + gap;
        if (used > budget) {
          next = index;
          break;
        }
      }
    }
    if (next === boundary) return;
    const active = document.activeElement;
    if (!focus.current && active instanceof HTMLElement) {
      const index = items.findIndex((item) => item.contains(active));
      if (index !== -1) focus.current = next !== undefined && index >= next ? trigger : active;
      else if (active === trigger && next === undefined)
        focus.current =
          items[boundary!]?.querySelector<HTMLElement>('button, input, a[href], [tabindex]') ?? null;
    }
    if (menu.current?.matches(':popover-open')) menu.current.hidePopover();
    setBoundary(next);
  });

  useLayoutEffect(() => {
    const host = ref.current!;
    const space = spaceFor(host);
    const items = [...host.querySelectorAll<HTMLElement>('.ui-action-item')].filter(
      (item) => item.closest('.ui-action-group') === host,
    );
    const check = () => measure(space, items);

    const resize = new ResizeObserver(check);
    resize.observe(space);
    for (const item of items) resize.observe(item);
    const changes = new MutationObserver(check);
    changes.observe(space, { childList: true, subtree: true, attributeFilter: ['hidden'] });
    check();
    return () => {
      resize.disconnect();
      changes.disconnect();
    };
  }, [actions, spaceFor, available]);

  useLayoutEffect(() => {
    focus.current?.focus({ preventScroll: true });
    focus.current = null;
  }, [boundary]);

  // Any suffix can become a popover without reparenting its mounted controls.
  const content = actions.reduceRight<ReactNode>((rest, action, index) => {
    const floating = index === boundary;
    return (
      <div
        key={action.key}
        className={floating ? 'ui-action-tail ui-popover' : 'ui-action-tail'}
        ref={floating ? menu : undefined}
        id={floating ? menuId : undefined}
        popover={floating ? 'auto' : undefined}
        role={floating ? 'region' : undefined}
        aria-label={floating ? label : undefined}
      >
        <div className="ui-action-item">{action}</div>
        {rest}
      </div>
    );
  }, null);

  return (
    <div
      id={id}
      className={className ? 'ui-row ui-action-group ' + className : 'ui-row ui-action-group'}
      ref={ref}
    >
      {content}
      <IconButton
        name="ellipsis"
        label={label}
        className="ui-action-more"
        ref={more}
        popoverTarget={overflow ? menuId : undefined}
        aria-controls={overflow ? menuId : undefined}
        hidden={!overflow}
      />
    </div>
  );
}
