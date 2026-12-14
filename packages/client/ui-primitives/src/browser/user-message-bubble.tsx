import type { ComponentProps } from 'react';
import css from './user-message-bubble.module.css';

export function UserMessageBubble({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={[css.bubble, className].filter(Boolean).join(' ')} />;
}
