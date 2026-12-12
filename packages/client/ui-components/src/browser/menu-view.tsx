import type { ComponentProps, ReactNode } from 'react';

export function MenuSurface({ className, onKeyDown, ...props }: ComponentProps<'div'>) {
  return (
    <div
      {...props}
      className={className ? 'ui-popover ui-menu-surface ' + className : 'ui-popover ui-menu-surface'}
      popover="auto"
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || props.role !== 'menu') return;
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled'),
        );
        if (!items.length) return;
        const current = items.findIndex((item) => item === document.activeElement);
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : event.key === 'ArrowDown'
                ? (current + 1) % items.length
                : event.key === 'ArrowUp'
                  ? current <= 0
                    ? items.length - 1
                    : current - 1
                  : -1;
        if (next < 0) return;
        event.preventDefault();
        items[next]?.focus();
      }}
    />
  );
}

export function MenuItemButton({ className, role = 'menuitem', ...props }: ComponentProps<'button'>) {
  return (
    <button
      {...props}
      type="button"
      tabIndex={-1}
      role={role}
      className={className ? 'ui-option ' + className : 'ui-option'}
    />
  );
}

export function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <div className="ui-menu-group" aria-hidden="true">
        {label}
      </div>
      {children}
    </div>
  );
}
