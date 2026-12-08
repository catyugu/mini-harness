import type { ComponentProps } from 'react';

type ButtonProps = ComponentProps<'button'> & {
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
};

export function Button({ className, type = 'button', variant = 'secondary', ...props }: ButtonProps) {
  return (
    <button
      {...props}
      className={className ? 'ui-button ' + className : 'ui-button'}
      type={type}
      data-variant={variant}
    />
  );
}
