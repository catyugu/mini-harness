import { useId, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';
import {
  Button,
  Icon,
  MenuGroup,
  MenuItemButton,
  MenuSurface,
  usePopover,
  type FloatingOptions,
} from '@mini-harness/ui-components';
import type {} from './api.ts';
import type { ModelDirectory } from '@mini-harness/models/providers';
import type {
  FactoryComponentPropsOf,
  PropsLocale,
  SnapshotSelector,
} from '@mini-harness/ui-slots/browser/api';

const placement: FloatingOptions = { width: 300, maxHeight: 420, align: 'end', prefer: 'above' };
function matches(label: string, term: string) {
  if (label.includes(term)) return true;
  if (term.length < 3) return false;
  let index = 0;
  for (const character of label) if (term[index] === character && ++index === term.length) return true;
  return false;
}
const key = ({ provider, id }: ModelChoice) => JSON.stringify([provider, id]);

function ModelLabel({ text }: { text: string }) {
  return <span className="ui-truncate">{text}</span>;
}

export function ModelPicker({
  useCatalog,
  t,
  choice,
  select,
  clear,
  signal,
  emptyLabel,
  label,
  variant,
  ref,
  useFactorySlot,
}: FactoryComponentPropsOf<'models.picker'> &
  PropsLocale<'models'> & { signal: AbortSignal; useCatalog: SnapshotSelector<ModelDirectory> }) {
  const Label = useFactorySlot('label', ModelLabel);
  emptyLabel ??= t('chooseModel');
  const { models, providers } = useCatalog((value) => value);
  const { trigger, panel, show, hide, isOpen } = usePopover(signal, placement);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState<string>();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const names = useMemo(() => new Map(providers.map(({ id, name }) => [id, name])), [providers]);
  const provider = (id: string) => names.get(id) ?? id;
  const configured = useMemo(
    () =>
      models
        .filter(({ configured }) => configured)
        .sort(
          (a, b) =>
            provider(a.provider).localeCompare(provider(b.provider)) ||
            a.provider.localeCompare(b.provider) ||
            a.name.localeCompare(b.name),
        ),
    [models, names],
  );
  const chosen = choice ? key(choice) : '';
  const selected = configured.find((model) => key(model) === chosen);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const filtered = configured.filter((model) => {
    const labels = [model.name, model.id, provider(model.provider), model.provider].map((label) =>
      label.toLowerCase(),
    );
    return terms.every((term) => labels.some((label) => matches(label, term)));
  });
  const showEmpty = clear && terms.every((term) => matches(emptyLabel.toLowerCase(), term));
  const keys = filtered.map(key);
  if (showEmpty) keys.unshift('');
  let highlighted = keys[0];
  if (cursor !== undefined && keys.includes(cursor)) highlighted = cursor;
  else if (!query.trim() && keys.includes(chosen)) highlighted = chosen;
  const optionId = (key: string) => listId + '-' + encodeURIComponent(key);
  const groups = new Map<string, typeof filtered>();
  for (const model of filtered) {
    const group = groups.get(model.provider) ?? [];
    group.push(model);
    groups.set(model.provider, group);
  }
  function open() {
    const button = trigger.current;
    if (
      !button?.getClientRects().length ||
      getComputedStyle(button).visibility === 'hidden' ||
      button.matches(':disabled') ||
      isOpen()
    )
      return;
    setQuery('');
    setCursor(undefined);
    show();
    input.current?.focus();
    requestAnimationFrame(() =>
      panel.current?.querySelector('.highlighted')?.scrollIntoView({ block: 'nearest' }),
    );
  }
  useImperativeHandle(ref, () => ({ open }));
  function choose(model?: ModelChoice) {
    hide();
    trigger.current?.focus();
    if (signal.aborted) return;
    if (model) select({ provider: model.provider, id: model.id });
    else clear?.();
  }
  function control(id: string, action: () => void, children: ReactNode) {
    return (
      <MenuItemButton
        key={id}
        id={optionId(id)}
        className={id === highlighted ? 'model-option highlighted' : 'model-option'}
        role="option"
        aria-selected={id === chosen}
        onPointerMove={() => setCursor(id)}
        onClick={action}
      >
        {children}
      </MenuItemButton>
    );
  }
  return (
    <div className="model-picker-control">
      <Button
        {...(variant === undefined ? {} : { variant })}
        ref={trigger}
        className="model-select"
        aria-haspopup="listbox"
        aria-controls={listId + '-picker'}
        aria-label={label ?? (selected ? t('modelLabel', { name: selected.name }) : emptyLabel)}
        title={selected ? provider(selected.provider) + ' / ' + selected.id : ''}
        onClick={() => (isOpen() ? hide() : open())}
      >
        <Label text={selected?.name ?? (choice?.id || emptyLabel)} />
        <Icon name="chevron" />
      </Button>
      <MenuSurface ref={panel} id={listId + '-picker'} className="model-picker">
        <input
          ref={input}
          className="model-search ui-input"
          type="search"
          role="combobox"
          aria-label={t('searchModels')}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-expanded={true}
          placeholder={t('searchModels')}
          aria-activedescendant={highlighted === undefined ? undefined : optionId(highlighted)}
          value={query}
          onChange={({ currentTarget }) => {
            setQuery(currentTarget.value);
            setCursor(undefined);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              if (highlighted !== undefined)
                choose(highlighted ? filtered.find((model) => key(model) === highlighted)! : undefined);
            } else if (keys.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              const index = highlighted === undefined ? 0 : keys.indexOf(highlighted);
              const next = keys[(index + (event.key === 'ArrowDown' ? 1 : -1) + keys.length) % keys.length];
              setCursor(next);
              if (next !== undefined)
                document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
            }
          }}
        />
        <div id={listId} className="model-results" role="listbox" aria-label={t('configuredModels')}>
          {showEmpty && control('', () => choose(), emptyLabel)}
          {[...groups].map(([id, variants]) => (
            <MenuGroup key={id} label={provider(id)}>
              {variants.map((model) =>
                control(
                  key(model),
                  () => choose(model),
                  <span className="model-option-label">
                    <strong>{model.name}</strong>
                    {model.id !== model.name && <small>{model.id}</small>}
                    <small>{t(model.input.includes('image') ? 'textImages' : 'textOnly')}</small>
                  </span>,
                ),
              )}
            </MenuGroup>
          ))}
        </div>
        {!keys.length && (
          <p className="model-empty hint" role="status">
            {t(configured.length ? 'noMatches' : 'configureProvider')}
          </p>
        )}
      </MenuSurface>
    </div>
  );
}
