import type { ComponentProps } from 'react';
import css from './meta-text.module.css';

export function MetaText({ className = '', ...props }: ComponentProps<'p'>) {
  return <p {...props} className={css.meta + (className ? ' ' + className : '')} />;
}
