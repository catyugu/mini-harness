import { createContext, memo, useContext, type ReactNode } from 'react';
import css from './text-shimmer.module.css';

const DecorativeCopy = createContext<boolean | undefined>(undefined);

interface TextShimmerProps {
  children: ReactNode;
  active?: boolean | undefined;
  className?: string | undefined;
  contentClassName?: string | undefined;
}

function TextContent({ children, className }: Pick<TextShimmerProps, 'children' | 'className'>) {
  const generated = useContext(DecorativeCopy) === true && typeof children === 'string';
  return (
    <span
      className={[css.text, className].filter(Boolean).join(' ')}
      data-shimmer-text={generated ? children : undefined}
    >
      {generated ? null : children}
    </span>
  );
}

/** Presentational children only: active rows add an inert decorative copy. */
export const TextShimmer = memo(function TextShimmer({
  children,
  active = false,
  className,
  contentClassName,
}: TextShimmerProps) {
  if (useContext(DecorativeCopy) !== undefined)
    return <TextContent className={className}>{children}</TextContent>;
  const content = typeof children === 'string' ? <TextContent>{children}</TextContent> : children;
  return (
    <span className={[css.root, className].filter(Boolean).join(' ')} data-shimmer={active || undefined}>
      <DecorativeCopy.Provider value={false}>
        <span className={[css.content, contentClassName].filter(Boolean).join(' ')}>{content}</span>
      </DecorativeCopy.Provider>
      {active && (
        <span className={css.decoration} aria-hidden="true" inert>
          <span className={css.sweep}>
            <DecorativeCopy.Provider value>
              <span className={[css.content, css.highlight, contentClassName].filter(Boolean).join(' ')}>
                {content}
              </span>
            </DecorativeCopy.Provider>
          </span>
        </span>
      )}
    </span>
  );
});
