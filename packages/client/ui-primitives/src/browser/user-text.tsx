import type { ReactNode } from 'react';
import css from './user-text.module.css';

export function UserTextRun({ text }: { text: string }) {
  return <span className={css.plainRun}>{text}</span>;
}

/** Resolved text and optional activation; the owning feature recognizes references. */
export function ReferenceChip({
  icon,
  label,
  title,
  onActivate,
}: {
  icon?: ReactNode;
  label: string;
  title: string;
  onActivate?: () => void;
}) {
  const contents = (
    <>
      {icon && <span className={css.icon}>{icon}</span>}
      {label}
    </>
  );
  return onActivate === undefined ? (
    <span className={css.chip} data-ref-chip title={title}>
      {contents}
    </span>
  ) : (
    <button
      type="button"
      className={css.chip}
      data-ref-chip
      title={title}
      onClick={(event) => {
        if (
          event.detail > 1 ||
          (event.detail !== 0 && event.currentTarget.ownerDocument.getSelection()?.isCollapsed === false)
        )
          return;
        onActivate();
      }}
    >
      {contents}
    </button>
  );
}
