import { useId, type ComponentProps, type ReactNode } from 'react';
import { Icon } from './icon-view.tsx';
import { TextShimmer } from './text-shimmer.tsx';
import css from './disclosure-row.module.css';

type DisclosureRowProps = Omit<ComponentProps<'div'>, 'title' | 'onToggle'> & {
  title: string;
  running?: boolean;
  headerAccessory?: ReactNode;
  collapsedContent?: ReactNode;
  bodyClassName?: string;
} & ({ open: boolean; onToggle(): void } | { open?: never; onToggle?: never });

export function DisclosureRow({
  title,
  open,
  onToggle,
  running = false,
  headerAccessory,
  collapsedContent,
  bodyClassName,
  className,
  children,
  ...props
}: DisclosureRowProps) {
  const id = useId();
  const Trigger = onToggle ? 'button' : 'div';
  return (
    <div
      {...props}
      className={[css.disclosure, className].filter(Boolean).join(' ')}
      data-disclosure
      data-open={open}
    >
      <div className={css.header} data-disclosure-header>
        <Trigger
          type={onToggle ? 'button' : undefined}
          className={css.trigger}
          data-disclosure-row
          aria-expanded={open}
          aria-controls={onToggle ? id : undefined}
          onClick={onToggle}
        >
          {onToggle && <Icon name="chevron" className={css.arrow!} />}
          <strong className={css.title}>
            <TextShimmer active={running}>{title}</TextShimmer>
          </strong>
          {!open && collapsedContent != null && (
            <span className={css.preview} data-disclosure-preview>
              {typeof collapsedContent === 'string'
                ? collapsedContent.replace(/\s+/g, ' ').trim()
                : collapsedContent}
            </span>
          )}
        </Trigger>
        {headerAccessory}
      </div>
      {open && (
        <div id={id} className={[css.body, bodyClassName].filter(Boolean).join(' ')}>
          {children}
        </div>
      )}
    </div>
  );
}
