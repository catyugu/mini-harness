import { cloneElement, useId, type ReactElement } from 'react';

export function Field({
  label,
  description,
  layout = 'stack',
  children,
}: {
  label: string;
  description?: string;
  layout?: 'stack' | 'wide' | 'compact';
  children: ReactElement<{ id?: string; 'aria-describedby'?: string }>;
}) {
  const generated = useId();
  const id = children.props.id ?? generated;
  const descriptionId = generated + '-description';
  return (
    <div className={'ui-field ui-field-' + layout}>
      <div>
        <label htmlFor={id} className="ui-field-label">
          {label}
        </label>
        {description && <small id={descriptionId}>{description}</small>}
      </div>
      {cloneElement(children, {
        id,
        ...(description && {
          'aria-describedby': [children.props['aria-describedby'], descriptionId].filter(Boolean).join(' '),
        }),
      })}
    </div>
  );
}
