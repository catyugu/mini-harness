import { useLayoutEffect, useRef, type ComponentProps } from 'react';
import css from './path-label.module.css';

/** Keep the filename visible when the path cannot fit its available width. */
export function PathLabel({
  path,
  className,
  ...attributes
}: { path: string } & Omit<ComponentProps<'span'>, 'children' | 'title' | 'ref'>) {
  const box = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const trimmed = path.replace(/[/\\]+$/, '');
  const value = trimmed || path;
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1;
  useLayoutEffect(() => {
    const outer = box.current!;
    const inner = text.current!;
    const apply = () => outer.toggleAttribute('data-path-clipped', inner.offsetWidth > outer.clientWidth);
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(outer);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [path]);
  return (
    <span
      {...attributes}
      ref={box}
      className={className ? `${css.label} ${className}` : css.label}
      title={path}
      data-path-label
    >
      <span ref={text} className={css.text}>
        <span className={css.directory}>{value.slice(0, cut)}</span>
        <span className={css.name} data-path-name>
          {value.slice(cut)}
        </span>
      </span>
    </span>
  );
}
