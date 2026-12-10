import type { ComponentProps } from 'react';

export const actionFeedbackMs = 1500;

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
