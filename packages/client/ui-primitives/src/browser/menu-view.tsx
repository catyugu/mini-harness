import type { ComponentProps, ReactNode } from 'react';

export function MenuSurface({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      {...props}
      className={className ? 'ui-popover ui-menu-surface ' + className : 'ui-popover ui-menu-surface'}
      popover="auto"
    />
  );
}

export function Menu({ role, onKeyDown, ...props }: ComponentProps<'div'> & { role: 'menu' | 'listbox' }) {
  return (
    <MenuSurface
      {...props}
      role={role}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        const selector = role === 'menu' ? '[role="menuitem"]:enabled' : '[role="option"]:enabled';
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(selector));
        if (!items.length) return;
        const current = items.findIndex((item) => item === document.activeElement);
        let next: number;
        switch (event.key) {
          case 'Home':
            next = 0;
            break;
          case 'End':
            next = items.length - 1;
            break;
          case 'ArrowDown':
            next = (current + 1) % items.length;
            break;
          case 'ArrowUp':
            next = current <= 0 ? items.length - 1 : current - 1;
            break;
          default:
            return;
        }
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
