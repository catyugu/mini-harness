import {
  Fragment,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react';

export interface Option {
  id: string;
  label: string;
  content?: ReactNode;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties | undefined;
  ariaLabel?: string;
  group?: { id: string; label: ReactNode };
}
export interface OptionListHandle {
  readonly element: HTMLDivElement;
  /** Returns true after consuming a navigation/activation key; text input stays with its owner. */
  keydown(event: KeyboardEvent): boolean;
}
export function optionId(listId: string, index: number) {
  return listId + '-option-' + index;
}
type Rows =
  | { items: readonly Option[]; onSelect(id: string, input: { tab: boolean }): void; children?: ReactNode }
  | { children: ReactNode; items?: never; onSelect?: never };
type OptionListProps = Rows & {
  id?: string;
  label: string;
  role?: 'listbox' | 'menu' | 'presentation';
  className?: string;
  hidden?: boolean;
  focus: 'direct' | 'active-descendant';
  autoFocus?: boolean;
  active?: string;
  initial?: 'first' | 'last' | undefined;
  selected?: string;
  onActiveChange?(id: string): void;
  onDismiss?(): void;
  activateOnTab?: boolean;
  ref?: Ref<OptionListHandle>;
};
const rowSelector =
  '[role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="switch"]';

/** Shared option markup and keyboard owner for selectors, completion and component menus. */
export function OptionList({
  id: explicitId,
  label,
  role = 'listbox',
  className = '',
  hidden,
  focus,
  active,
  initial,
  autoFocus = true,
  selected,
  onActiveChange,
  onDismiss,
  activateOnTab = false,
  ref,
  ...rows
}: OptionListProps) {
  const generatedId = useId();
  const id = explicitId ?? generatedId;
  const host = useRef<HTMLDivElement>(null);
  const focused = useRef<{ element: HTMLElement; index: number }>(undefined);
  const search = useRef({ text: '', time: 0 });
  const buttons = () =>
    [...host.current!.querySelectorAll<HTMLElement>(rowSelector)].filter(
      (item) => !item.matches(':disabled, [aria-disabled="true"]') && !item.closest('[hidden], [inert]'),
    );
  function highlight(item: HTMLElement | undefined) {
    if (!item) return;
    if (focus === 'direct') item.focus({ preventScroll: true });
    else if (item.dataset.optionId !== undefined) onActiveChange?.(item.dataset.optionId);
    item.scrollIntoView({ block: 'nearest' });
  }
  function keydown(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return false;
    if (
      focus === 'direct' &&
      event.target instanceof Element &&
      event.target.matches('input, textarea, [contenteditable="true"]')
    )
      return false;
    const enabled = buttons();
    let current = enabled.findIndex((item) => item === document.activeElement);
    if (focus === 'active-descendant')
      current = enabled.findIndex((item) => item.dataset.optionId === active);
    const item = enabled[current];
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onDismiss?.();
      return true;
    }
    if (event.key === 'Enter' || (event.key === 'Tab' && activateOnTab && !event.shiftKey)) {
      if (!item) return false;
      event.preventDefault();
      if (rows.items && item.dataset.optionId !== undefined)
        rows.onSelect(item.dataset.optionId, { tab: event.key === 'Tab' });
      else item.click();
      return true;
    }
    if (event.key === 'Tab') {
      onDismiss?.();
      return false;
    }
    let next: number | undefined;
    if (enabled.length) {
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = enabled.length - 1;
      if (event.key === 'ArrowDown') next = (current + 1) % enabled.length;
      if (event.key === 'ArrowUp') next = (current + enabled.length - 1) % enabled.length;
      if (event.key === 'ArrowUp' && current < 0) next = enabled.length - 1;
    }
    if (focus === 'direct' && event.key.length === 1 && event.key !== ' ') {
      const time = performance.now();
      let text = event.key.toLocaleLowerCase();
      if (time - search.current.time < 700 && search.current.text !== text) text = search.current.text + text;
      search.current = { text, time };
      next = enabled.findIndex((_, offset) => {
        const candidate = enabled[(current + 1 + offset) % enabled.length]!;
        return (candidate.getAttribute('aria-label') ?? candidate.textContent ?? '')
          .toLocaleLowerCase()
          .startsWith(text);
      });
      if (next >= 0) next = (current + 1 + next) % enabled.length;
    }
    if (next === undefined || next < 0) return false;
    event.preventDefault();
    highlight(enabled[next]);
    return true;
  }
  useImperativeHandle(ref, () => ({ element: host.current!, keydown }));
  useLayoutEffect(() => {
    if (focus !== 'direct' || !autoFocus) return;
    const root = host.current!;
    const focusInitial = () => {
      const enabled = buttons();
      let item = enabled.find((item) => item.dataset.optionId === active) ?? enabled[0];
      if (initial === 'first') item = enabled[0];
      if (initial === 'last') item = enabled.at(-1);
      if (item) highlight(item);
      else root.focus({ preventScroll: true });
    };
    focusInitial();
    // Bound Slot children may arrive after this collection commits.
    const changed = new MutationObserver(() => {
      if (!root.isConnected || !root.checkVisibility({ visibilityProperty: true })) return;
      if (document.activeElement === root) focusInitial();
      else if (
        focused.current &&
        !root.contains(focused.current.element) &&
        document.activeElement === document.body
      ) {
        const enabled = buttons();
        const next = enabled[Math.min(focused.current.index, enabled.length - 1)];
        if (next) highlight(next);
        else root.focus({ preventScroll: true });
      }
    });
    changed.observe(root, { childList: true, subtree: true });
    return () => changed.disconnect();
  }, [focus, autoFocus]);
  useLayoutEffect(() => {
    if (focus !== 'active-descendant' || active === undefined) return;
    buttons()
      .find((item) => item.dataset.optionId === active)
      ?.scrollIntoView({ block: 'nearest' });
  }, [focus, active]);
  return (
    <div
      id={id}
      hidden={hidden}
      ref={host}
      role={role}
      aria-label={role === 'presentation' ? undefined : label}
      className={className}
      tabIndex={-1}
      onFocus={(event) => {
        if (focus === 'direct')
          focused.current = { element: event.target, index: Math.max(0, buttons().indexOf(event.target)) };
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget) && event.target.isConnected)
          focused.current = undefined;
      }}
      onKeyDown={(event) => keydown(event.nativeEvent)}
    >
      {rows.items?.map((item, index) => (
        <Fragment key={item.id}>
          {item.group && item.group.id !== rows.items?.[index - 1]?.group?.id && (
            <div className="ui-option-group" role="presentation">
              {item.group.label}
            </div>
          )}
          <button
            type="button"
            id={optionId(id, index)}
            role={role === 'menu' ? 'menuitem' : 'option'}
            className={'ui-option ' + (item.className ?? '')}
            style={item.style}
            tabIndex={-1}
            data-option-id={item.id}
            data-active={item.id === active || undefined}
            aria-label={item.ariaLabel ?? item.label}
            aria-selected={item.id === selected}
            disabled={item.disabled}
            onMouseDown={(event) => {
              if (focus === 'active-descendant') event.preventDefault();
            }}
            onPointerMove={(event) => {
              if (!item.disabled && event.pointerType !== 'touch') highlight(event.currentTarget);
            }}
            onClick={() => rows.onSelect(item.id, { tab: false })}
          >
            {item.content ?? item.label}
          </button>
        </Fragment>
      ))}
      {rows.children}
    </div>
  );
}
