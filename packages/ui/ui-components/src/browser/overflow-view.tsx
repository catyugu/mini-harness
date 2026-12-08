import { useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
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
  const [collapsed, setCollapsed] = useState(false);

  useLayoutEffect(() => {
    const lifetime = new AbortController();
    bindPopover(more.current!, menu.current!, lifetime.signal, { align: 'end' });
    return () => lifetime.abort();
  }, []);

  useLayoutEffect(() => {
    const host = ref.current!;
    const space = spaceFor(host);
    const trigger = more.current!;
    const group = menu.current!;
    function measure() {
      const widths = [...group.children].map((item) => item.getBoundingClientRect().width).filter(Boolean);
      const gap = parseFloat(getComputedStyle(group).columnGap) || 0;
      const width = widths.reduce((sum, item) => sum + item, Math.max(0, widths.length - 1) * gap);
      const next = width > (available ? available(space) : space.clientWidth);
      if (next === collapsed) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && group.contains(active)) focus.current = next ? trigger : active;
      else if (!next && active === trigger)
        focus.current = group.querySelector<HTMLElement>('button, input, a[href], [tabindex]');
      if (!next && group.matches(':popover-open')) group.hidePopover();
      setCollapsed(next);
    }

    const resize = new ResizeObserver(measure);
    resize.observe(space);
    for (const item of group.children) resize.observe(item);
    const changes = new MutationObserver(measure);
    changes.observe(space, { childList: true, subtree: true, attributeFilter: ['hidden'] });
    measure();
    return () => {
      resize.disconnect();
      changes.disconnect();
    };
  }, [actions, spaceFor, available, collapsed]);

  useLayoutEffect(() => {
    focus.current?.focus({ preventScroll: true });
    focus.current = null;
  }, [collapsed]);

  return (
    <div
      id={id}
      className={className ? 'ui-row ui-action-group ' + className : 'ui-row ui-action-group'}
      ref={ref}
      data-overflow={collapsed ? '' : undefined}
    >
      <IconButton
        name="ellipsis"
        label={label}
        className="ui-action-more"
        ref={more}
        popoverTarget={menuId}
        aria-controls={menuId}
        hidden={!collapsed}
      />
      <div
        id={menuId}
        className="ui-action-items ui-popover"
        popover="auto"
        role="region"
        aria-label={label}
        ref={menu}
      >
        {actions.map((action) => (
          <div className="ui-action-item" key={action.key}>
            {action}
          </div>
        ))}
      </div>
    </div>
  );
}
