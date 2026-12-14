import {
  useId,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Icon } from './icon-view.tsx';
import css from './menu.module.css';

export function MenuSurface({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={[css.surface, className].filter(Boolean).join(' ')} data-menu-surface />;
}

export interface MenuItem {
  id: string;
  label: ReactNode;
  description?: string;
  disabled?: boolean;
  danger?: boolean;
}

export function Menu({
  open,
  anchor,
  items = [],
  children,
  selectedId,
  onSelect,
  onClose,
  align = 'start',
  side = 'bottom',
  autoFocus = false,
  role = 'menu',
  label,
  className,
  listClassName,
}: {
  open: boolean;
  anchor: ReactNode;
  items?: readonly MenuItem[];
  children?: ReactNode;
  selectedId?: string;
  onSelect?(id: string): void;
  onClose(): void;
  align?: 'start' | 'end';
  side?: 'top' | 'bottom';
  autoFocus?: boolean;
  role?: 'menu' | 'listbox' | 'presentation';
  label: string;
  className?: string;
  listClassName?: string;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  }, [onClose]);
  const id = useId();
  const anchorName = '--menu-' + id.replace(/[^\w-]/g, '');
  const focusAnchor = () =>
    host.current?.querySelector<HTMLElement>('button, input, [tabindex]')?.focus({ preventScroll: true });
  useLayoutEffect(() => {
    if (!open) return;
    const surface = panel.current!;
    const source = host.current!.querySelector<HTMLElement>('button, input, [tabindex]')!;
    const controls = source.getAttribute('aria-controls');
    source.setAttribute('aria-controls', id);
    const native = surface as HTMLElement & { showPopover(options: { source: HTMLElement }): void };
    native.showPopover({ source });
    const checkAnchor = () => {
      if (
        !source.isConnected ||
        source.closest('[inert], [hidden]') ||
        !source.checkVisibility({ visibilityProperty: true })
      )
        close.current();
    };
    const observer = new MutationObserver(checkAnchor);
    for (let element: HTMLElement | null = source; element; element = element.parentElement)
      observer.observe(element, { attributes: true, attributeFilter: ['inert', 'hidden', 'style', 'class'] });
    if (autoFocus)
      (
        surface.querySelector<HTMLElement>(
          '[aria-selected="true"], [role="menuitemradio"][aria-checked="true"]',
        ) ??
        surface.querySelector<HTMLElement>(
          '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="switch"]',
        )
      )?.focus();
    return () => {
      observer.disconnect();
      if (surface.matches(':popover-open')) surface.hidePopover();
      if (controls === null) source.removeAttribute('aria-controls');
      else source.setAttribute('aria-controls', controls);
    };
  }, [open, autoFocus, id]);
  const radio = role === 'menu' && selectedId !== undefined;
  function select(id: string) {
    const active = document.activeElement;
    onSelect?.(id);
    onClose();
    if (document.activeElement === active) focusAnchor();
  }
  return (
    <span
      ref={host}
      className={[css.anchor, className].filter(Boolean).join(' ')}
      style={{ '--menu-anchor': anchorName } as CSSProperties}
    >
      {anchor}
      {open && (
        <MenuSurface
          ref={panel}
          popover="auto"
          id={id}
          className={listClassName}
          role={role}
          aria-label={label}
          data-align={align}
          data-side={side}
          onToggle={(event) => {
            if (event.newState === 'closed') onClose();
          }}
          onKeyDown={(event) => {
            if (event.defaultPrevented || event.nativeEvent.isComposing) return;
            if (event.key === 'Escape' || (event.key === 'Tab' && event.shiftKey)) {
              event.preventDefault();
              onClose();
              focusAnchor();
              return;
            }
            if (event.target instanceof HTMLInputElement && event.key !== 'Tab') return;
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>(
                '[role="menuitem"]:enabled, [role="menuitemradio"]:enabled, [role="menuitemcheckbox"]:enabled, [role="option"]:enabled, [role="switch"]:enabled',
              ),
            );
            if (!buttons.length) return;
            const current = buttons.findIndex((item) => item === document.activeElement);
            if (event.key === 'Tab' && current >= 0) {
              event.preventDefault();
              const active = document.activeElement;
              buttons[current]?.click();
              if (document.activeElement === active) focusAnchor();
              return;
            }
            let next: number;
            switch (event.key) {
              case 'Home':
                next = 0;
                break;
              case 'End':
                next = buttons.length - 1;
                break;
              case 'ArrowDown':
                next = (current + 1) % buttons.length;
                break;
              case 'ArrowUp':
                next = current <= 0 ? buttons.length - 1 : current - 1;
                break;
              default:
                return;
            }
            event.preventDefault();
            buttons[next]?.focus();
          }}
        >
          {items.map((item) => (
            <MenuItemButton
              key={item.id}
              role={role === 'listbox' ? 'option' : radio ? 'menuitemradio' : 'menuitem'}
              aria-selected={role === 'listbox' ? item.id === selectedId : undefined}
              aria-checked={radio ? item.id === selectedId : undefined}
              aria-disabled={item.disabled || undefined}
              data-danger={item.danger || undefined}
              {...(item.description ? { description: item.description } : {})}
              onClick={() => {
                if (!item.disabled) select(item.id);
              }}
            >
              {item.label}
            </MenuItemButton>
          ))}
          {children}
        </MenuSurface>
      )}
    </span>
  );
}

export function MenuItemButton({
  className,
  role = 'menuitem',
  description,
  children,
  ...props
}: ComponentProps<'button'> & { description?: string; 'data-highlighted'?: boolean | undefined }) {
  const selected =
    props['aria-selected'] === true ||
    props['aria-selected'] === 'true' ||
    ((role === 'menuitemradio' || role === 'menuitemcheckbox') &&
      (props['aria-checked'] === true || props['aria-checked'] === 'true'));
  return (
    <button
      {...props}
      type="button"
      tabIndex={-1}
      role={role}
      className={[css.item, className].filter(Boolean).join(' ')}
      data-menu-item
    >
      {description === undefined ? (
        children
      ) : (
        <span className={css.label}>
          <strong>{children}</strong>
          <small>{description}</small>
        </span>
      )}
      {selected && !(role === 'option' && props['data-highlighted']) && (
        <Icon name="check" className={css.check!} />
      )}
    </button>
  );
}

export function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <div className={css.group} aria-hidden="true">
        {label}
      </div>
      {children}
    </div>
  );
}
