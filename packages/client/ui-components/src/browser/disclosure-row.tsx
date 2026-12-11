import type { ComponentProps, ReactNode } from 'react';
import { Icon } from './icon-view.tsx';

export function DisclosureRow({
  title,
  children,
  className,
  ...props
}: Omit<ComponentProps<'details'>, 'title'> & { title: ReactNode }) {
  return (
    <details {...props} className={'ui-disclosure' + (className ? ' ' + className : '')}>
      <summary>
        <Icon name="chevron" />
        {title}
      </summary>
      {children}
    </details>
  );
}
