import type { ComponentProps } from 'react';
import type { PluginIcon } from '@mini-harness/plugin-api/descriptor';
import { Icon } from './icon-view.tsx';
import css from './button.module.css';

type ButtonProps = ComponentProps<'button'> & {
  variant?: 'primary' | 'ghost' | 'outline' | 'toolbar';
  size?: 'md' | 'sm';
} & ({ icon: PluginIcon; label: string; children?: never } | { icon?: never; label?: never });

export function Button({
  className,
  type = 'button',
  variant = 'ghost',
  size = 'md',
  icon,
  label,
  title,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={[css.button, className].filter(Boolean).join(' ')}
      data-variant={variant}
      data-size={size}
      data-icon-only={icon !== undefined || undefined}
      aria-label={label ?? props['aria-label']}
      title={title ?? label}
    >
      {icon === undefined ? children : <Icon name={icon} />}
    </button>
  );
}
