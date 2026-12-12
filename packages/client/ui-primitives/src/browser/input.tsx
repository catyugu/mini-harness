import type { ComponentProps } from 'react';
import css from './input.module.css';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input {...props} className={[css.input, className].filter(Boolean).join(' ')} />;
}
