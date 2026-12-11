import type { ReactNode } from 'react';

export function PanelHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={'ui-panel-header' + (className ? ' ' + className : '')}>
      <div>
        <h3>{title}</h3>
        {description && <small>{description}</small>}
      </div>
      {actions && <div className="ui-actions">{actions}</div>}
    </header>
  );
}
