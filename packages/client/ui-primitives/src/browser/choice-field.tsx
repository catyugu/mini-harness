import { Button } from './button-view.tsx';
import { Icon } from './icon-view.tsx';
import { Menu, useListbox } from './menu-view.tsx';
import css from './choice-field.module.css';

export function ChoiceField({
  label,
  description,
  options,
  selected,
  state,
  formatError,
  onSelect,
}: {
  label: string;
  description?: string;
  options: readonly { id: string; label: string }[];
  selected: string;
  state: { saving: boolean; writable: boolean; reason: unknown; error: unknown };
  formatError(error: unknown): string;
  onSelect(value: string): void;
}) {
  const { menu, trigger } = useListbox();
  const caption = options.find(({ id }) => id === selected)!.label;
  return (
    <div className={css.field!} aria-busy={state.saving || undefined}>
      {description ? (
        <span className={css.label!}>
          <strong>{label}</strong>
          <small>{description}</small>
        </span>
      ) : (
        <strong className={css.label!}>{label}</strong>
      )}
      <Menu
        {...menu}
        label={label}
        items={options}
        selectedId={selected}
        onSelect={onSelect}
        anchor={
          <Button
            variant="outline"
            disabled={!state.writable || state.saving}
            aria-label={label + ': ' + caption}
            {...trigger}
          >
            {caption}
            <Icon name="chevron" />
          </Button>
        }
      />
      {state.reason ? <p className={css.notice!}>{formatError(state.reason)}</p> : null}
      {state.error ? (
        <p className={css.error!} role="alert">
          {formatError(state.error)}
        </p>
      ) : null}
    </div>
  );
}
