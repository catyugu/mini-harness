import type { ComponentProps } from 'react';
import { Icon } from './icon-view.tsx';
import css from './checkbox.module.css';

type CheckboxProps = Omit<ComponentProps<'input'>, 'type' | 'onChange' | 'children'> & {
  label: string;
  checked: boolean;
  onChange(checked: boolean): void;
  indeterminate?: boolean;
};

export function Checkbox({
  label,
  checked,
  onChange,
  indeterminate = false,
  className,
  title,
  ref,
  ...props
}: CheckboxProps) {
  return (
    <label className={[css.checkbox, className].filter(Boolean).join(' ')} title={title}>
      <span className={css.control}>
        <input
          {...props}
          type="checkbox"
          checked={checked}
          ref={(element) => {
            if (element) element.indeterminate = indeterminate;
            if (typeof ref === 'function') return ref(element);
            if (ref) ref.current = element;
          }}
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
        <Icon name="check" className={css.mark!} />
        <span className={css.dash} aria-hidden="true" />
      </span>
      <span>{label}</span>
    </label>
  );
}
