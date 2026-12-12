import type { ReactNode } from 'react';
import css from './tag.module.css';

export function Tag({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: 'neutral' | 'danger';
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={[css.tag, className].filter(Boolean).join(' ')} data-tone={tone}>
      {children}
    </span>
  );
}
