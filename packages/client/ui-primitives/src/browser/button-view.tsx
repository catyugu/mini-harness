import type { ComponentProps } from 'react';
import type { PluginIcon } from '@mini-harness/plugin-api/descriptor';
import { Icon } from './icon-view.tsx';

export const actionFeedbackMs = 1500;

type ButtonProps = ComponentProps<'button'> & {
  variant?: 'primary' | 'secondary' | 'quiet' | 'toolbar' | 'danger';
} & ({ icon: PluginIcon; label: string; children?: never } | { icon?: never; label?: never });

export function Button({
  className,
  type = 'button',
  variant,
  icon,
  label,
  title,
  children,
  ...props
}: ButtonProps) {
  const appearance = variant ?? (icon === undefined ? 'secondary' : 'toolbar');
  const base = icon !== undefined || appearance === 'toolbar' ? 'icon-button' : 'ui-button';
  return (
    <button
      {...props}
      className={className ? base + ' ' + className : base}
      type={type}
      data-variant={appearance}
      aria-label={label ?? props['aria-label']}
      title={title ?? label}
    >
      {icon === undefined ? children : <Icon name={icon} />}
    </button>
  );
}
