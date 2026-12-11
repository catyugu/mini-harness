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
  children: ReactElement<{ id?: string }>;
}) {
  const generated = useId();
  const id = children.props.id ?? generated;
  return (
    <div className={'ui-field ui-field-' + layout}>
      <label htmlFor={id}>
        <span className="ui-field-label">{label}</span>
        {description && <small>{description}</small>}
      </label>
      {cloneElement(children, { id })}
    </div>
  );
}
