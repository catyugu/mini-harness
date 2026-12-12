import type { ComponentProps } from 'react';
import css from './switch.module.css';

type SwitchProps = Omit<
  ComponentProps<'button'>,
  'type' | 'role' | 'aria-checked' | 'aria-label' | 'onClick' | 'onChange' | 'children'
> & {
  label: string;
  checked: boolean;
  onChange(checked: boolean): void;
};

export function Switch({ label, checked, onChange, className, ...props }: SwitchProps) {
  return (
    <button
      {...props}
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      className={className ? `${css.switch} ${className}` : css.switch}
      onClick={() => onChange(!checked)}
    >
      <span className={css.thumb} />
    </button>
  );
}
