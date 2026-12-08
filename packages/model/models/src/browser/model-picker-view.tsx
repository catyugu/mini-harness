import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';
import { Button, Icon, usePopover, type FloatingOptions } from '@mini-harness/ui-components';
import type { ModelsData } from './api.ts';

const placement: FloatingOptions = { width: 300, maxHeight: 420, align: 'end', prefer: 'above' };
function matches(label: string, term: string) {
  if (label.includes(term)) return true;
  if (term.length < 3) return false;
  let index = 0;
  for (const character of label) if (term[index] === character && ++index === term.length) return true;
  return false;
}
const key = ({ provider, id }: ModelChoice) => JSON.stringify([provider, id]);

export function ModelPicker({
  catalog,
  choice,
  select,
  clear,
  signal,
  emptyLabel = 'Choose model',
  label,
  variant,
  openRequest,
}: {
  catalog: ModelsData;
  choice: ModelChoice | null;
  select(model: ModelChoice): void;
  clear?(): void;
  signal: AbortSignal;
  emptyLabel?: string;
  label?: string;
  variant?: 'quiet' | 'secondary';
  openRequest?: number;
}) {
  const { models, providers } = useSyncExternalStore(catalog.subscribe, catalog.get);
  const { trigger, panel, show, hide, isOpen } = usePopover(signal, placement);
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(false);
  const [cursor, setCursor] = useState<string>();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const seenRequest = useRef(openRequest);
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
  const highlighted =
    cursor !== undefined && keys.includes(cursor)
      ? cursor
      : !query.trim() && keys.includes(chosen)
        ? chosen
        : keys[0];
  const optionId = (key: string) => listId + '-' + encodeURIComponent(key);
  const option = () =>
    highlighted === undefined ? undefined : document.getElementById(optionId(highlighted));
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
    requestAnimationFrame(() => option()?.scrollIntoView({ block: 'nearest' }));
  }
  useLayoutEffect(() => {
    if (seenRequest.current !== openRequest) {
      seenRequest.current = openRequest;
      open();
    }
  }, [openRequest]);
  function choose(model?: ModelChoice) {
    hide();
    trigger.current?.focus();
    if (signal.aborted) return;
    if (model) select({ provider: model.provider, id: model.id });
    else clear?.();
  }
  function control(id: string, action: () => void, children: ReactNode) {
    return (
      <button
        key={id}
        id={optionId(id)}
        type="button"
        tabIndex={-1}
        className={'ui-option model-option' + (id === highlighted ? ' highlighted' : '')}
        role="option"
        aria-selected={id === chosen}
        onPointerMove={() => setCursor(id)}
        onClick={action}
      >
        {children}
      </button>
    );
  }
  return (
    <div className="model-picker-control">
      <Button
        variant={variant}
        ref={trigger}
        className="model-select"
        aria-haspopup="listbox"
        aria-expanded={shown}
        aria-controls={listId + '-picker'}
        aria-label={label ?? (selected ? 'Model: ' + selected.name : emptyLabel)}
        title={selected ? provider(selected.provider) + ' / ' + selected.id : ''}
        onClick={() => (isOpen() ? hide() : open())}
      >
        <span className="ui-truncate">{selected?.name ?? (choice?.id || emptyLabel)}</span>
        <Icon name="chevron" />
      </Button>
      <div
        ref={panel}
        id={listId + '-picker'}
        className="ui-popover model-picker"
        popover="auto"
        onToggle={(event) => setShown(event.newState === 'open')}
      >
        <input
          ref={input}
          className="model-search ui-input"
          type="search"
          role="combobox"
          aria-label="Search models"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-expanded={true}
          placeholder="Search models"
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
              option()?.click();
            } else if (keys.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              const index = highlighted === undefined ? 0 : keys.indexOf(highlighted);
              const next = keys[(index + (event.key === 'ArrowDown' ? 1 : -1) + keys.length) % keys.length];
              setCursor(next);
              document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
            }
          }}
        />
        <div id={listId} className="model-results" role="listbox" aria-label="Configured models">
          {showEmpty && control('', () => choose(), emptyLabel)}
          {[...groups].map(([id, variants]) => (
            <div key={id} role="group" aria-label={provider(id)}>
              <div className="model-provider" aria-hidden="true">
                {provider(id)}
              </div>
              {variants.map((model) =>
                control(
                  key(model),
                  () => choose(model),
                  <span className="model-option-label">
                    <strong>{model.name}</strong>
                    {model.id !== model.name && <small>{model.id}</small>}
                    <small>{model.input.includes('image') ? 'Text and images' : 'Text only'}</small>
                  </span>,
                ),
              )}
            </div>
          ))}
        </div>
        {shown && !keys.length && (
          <p className="model-empty hint" role="status">
            {configured.length ? 'No matching models.' : 'Configure a provider in Settings to use a model.'}
          </p>
        )}
      </div>
    </div>
  );
}
