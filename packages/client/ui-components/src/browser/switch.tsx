import type { ComponentProps } from 'react';

type SwitchProps = Omit<
  ComponentProps<'input'>,
  'type' | 'role' | 'checked' | 'defaultChecked' | 'onChange' | 'aria-label'
> & {
  label: string;
  checked: boolean;
  onChange(checked: boolean): void;
};

/** A controlled switch with native checkbox, keyboard and form semantics. */
export function Switch({ label, checked, onChange, className, ...props }: SwitchProps) {
  return (
    <input
      {...props}
      type="checkbox"
      role="switch"
      aria-label={label}
      className={className ? 'toggle ' + className : 'toggle'}
      checked={checked}
      onChange={({ currentTarget }) => onChange(currentTarget.checked)}
    />
  );
}
