import type { ComponentProps, ReactNode } from 'react';
import { Icon } from './icon-view.tsx';

type DisclosureRowProps = Omit<ComponentProps<'details'>, 'title'> & {
  title: string;
  summaryContent?: ReactNode;
};

/** The native disclosure owns local open state; a caller may control it through open and onToggle. */
export function DisclosureRow({
  title,
  summaryContent,
  className,
  children,
  ...props
}: DisclosureRowProps) {
  return (
    <details {...props} className={className ? 'ui-disclosure ' + className : 'ui-disclosure'}>
      <summary>
        <Icon name="chevron" />
        <strong className="ui-disclosure-title">{title}</strong>
        {summaryContent}
      </summary>
      {children}
    </details>
  );
}
