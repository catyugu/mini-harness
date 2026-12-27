import type { ComponentProps } from 'react';
import css from './input.module.css';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input {...props} className={[css.control, className].filter(Boolean).join(' ')} />;
}

export function Select({ className, ...props }: ComponentProps<'select'>) {
  return <select {...props} className={[css.control, className].filter(Boolean).join(' ')} />;
}
