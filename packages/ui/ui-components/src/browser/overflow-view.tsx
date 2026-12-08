import {
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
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
  const reveal = useRef<() => void>(null);
  const focus = useRef<HTMLElement>(null);
  const [boundary, setBoundary] = useState<number>();
  const overflow = boundary !== undefined && boundary < actions.length;

  useLayoutEffect(() => {
    const host = ref.current!;
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    const panel = document.createElement('div');
    panel.popover = 'auto';
    panel.part.add('overflow-menu');
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', label);
    const tail = document.createElement('slot');
    tail.name = 'overflow';
    panel.append(tail);
    const trigger = document.createElement('slot');
    trigger.name = 'more';
    root.replaceChildren(document.createElement('slot'), trigger, panel);
    menu.current = panel;
    const lifetime = new AbortController();
    reveal.current = bindPopover(more.current!, panel, lifetime.signal, { align: 'end' });
    return () => {
      lifetime.abort();
      root.replaceChildren();
      menu.current = null;
      reveal.current = null;
    };
  }, [label]);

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
      else if (active === trigger && next === undefined && boundary !== undefined)
        focus.current = items[boundary]?.querySelector<HTMLElement>('button, input, a[href], [tabindex]') ?? null;
    }
    if (menu.current?.matches(':popover-open')) menu.current.hidePopover();
    setBoundary(next);
  });

  useLayoutEffect(() => {
    const host = ref.current!;
    const space = spaceFor(host);
    const items = [...host.querySelectorAll<HTMLElement>(':scope > .ui-action-item')];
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

  return (
    <div
      id={id}
      className={className ? 'ui-row ui-action-group ' + className : 'ui-row ui-action-group'}
      ref={ref}
    >
      {actions.map((action, index) => (
        <div
          key={action.key}
          className="ui-action-item"
          slot={boundary !== undefined && index >= boundary ? 'overflow' : undefined}
        >
          {action}
        </div>
      ))}
      <IconButton
        name="ellipsis"
        label={label}
        className="ui-action-more"
        ref={more}
        slot="more"
        hidden={!overflow}
        onClick={() => {
          if (menu.current?.matches(':popover-open')) menu.current.hidePopover();
          else reveal.current?.();
        }}
      />
    </div>
  );
}
