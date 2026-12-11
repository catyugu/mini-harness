import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ModelChoice, ModelSummary } from '@mini-harness/llm/vocabulary';
import {
  Button,
  Icon,
  Popup,
  OptionList,
  optionId,
  type Option,
  type OptionListHandle,
  type PopupOpening,
} from '@mini-harness/ui-components';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { ModelLabelOwner, ModelMenuControls, ModelPickerProps } from './api.ts';
import type { ModelDirectory } from '@mini-harness/models/providers';
import type { PropsLocale, SnapshotSelector } from '@mini-harness/ui-slots/browser/api';

const placement = { width: 300, maxHeight: 420, align: 'end', prefer: 'above' } as const;
const key = ({ provider, id }: ModelChoice) => JSON.stringify([provider, id]);
function matches(label: string, term: string) {
  if (label.includes(term)) return true;
  if (term.length < 3) return false;
  let index = 0;
  for (const character of label) if (term[index] === character && ++index === term.length) return true;
  return false;
}
function caption(
  model: ModelSummary,
  names: ReadonlyMap<string, string>,
  chosen: string,
  placement: ModelLabelOwner['placement'],
) {
  return (
    <Slot
      name="conversation.input.model.label"
      owner={{
        provider: { id: model.provider, name: names.get(model.provider) ?? model.provider },
        model,
        placement,
        selected: key(model) === chosen,
      }}
      fallback={model.name}
    />
  );
}
type PickerViewProps = ModelPickerProps &
  PropsLocale<'models'> & {
    signal: AbortSignal;
    useCatalog: SnapshotSelector<ModelDirectory>;
  };

export function ModelPicker(props: PickerViewProps) {
  const { useCatalog, t, choice, signal, label, name, variant, disabled = false } = props;
  const emptyLabel = props.emptyLabel ?? t('chooseModel');
  const { models, providers } = useCatalog((value) => value);
  const names = useMemo(() => new Map(providers.map(({ id, name }) => [id, name])), [providers]);
  const ready = useMemo(
    () =>
      models
        .filter(({ configured }) => configured)
        .sort(
          (a, b) =>
            (names.get(a.provider) ?? a.provider).localeCompare(names.get(b.provider) ?? b.provider) ||
            a.provider.localeCompare(b.provider) ||
            a.name.localeCompare(b.name),
        ),
    [models, names],
  );
  const chosen = choice ? key(choice) : '';
  const selected = ready.find((model) => key(model) === chosen);
  const [failure, setFailure] = useState('');
  const reportFailure = (message: string) => {
    if (!signal.aborted) setFailure(message);
  };
  let triggerLabel = emptyLabel;
  if (selected) triggerLabel = t('modelLabel', { name: selected.name });
  return (
    <div className="model-picker-control">
      <Popup
        signal={signal}
        label={label ?? triggerLabel}
        placement={placement}
        className="ui-options model-picker"
        trigger={(trigger) => (
          <Button
            {...trigger}
            {...(variant === undefined ? {} : { variant })}
            name={name}
            disabled={disabled}
            className="ui-select-trigger"
            aria-label={label ?? triggerLabel}
            title={selected ? (names.get(selected.provider) ?? selected.provider) + ' / ' + selected.id : ''}
          >
            <span className="ui-truncate">
              {selected ? caption(selected, names, chosen, 'trigger') : choice?.id || emptyLabel}
            </span>
            <Icon name="chevron" />
          </Button>
        )}
      >
        {(opening) => (
          <ModelMenu
            {...props}
            {...opening}
            models={ready}
            names={names}
            chosen={chosen}
            emptyLabel={emptyLabel}
            reportFailure={reportFailure}
          />
        )}
      </Popup>
      {failure && (
        <p role="alert" className="form-error">
          {failure}
        </p>
      )}
    </div>
  );
}

function ModelMenu({
  models,
  names,
  chosen,
  emptyLabel,
  select,
  clear,
  disabled,
  t,
  signal,
  close,
  reportFailure,
}: PickerViewProps &
  PopupOpening & {
    models: ModelSummary[];
    names: ReadonlyMap<string, string>;
    chosen: string;
    emptyLabel: string;
    reportFailure(message: string): void;
  }) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState<string>();
  const [pane, setPane] = useState<{ key: string; title: string }>();
  const input = useRef<HTMLInputElement>(null);
  const paneRef = useRef<HTMLElement>(null);
  const returnTo = useRef<HTMLElement>(null);
  const list = useRef<OptionListHandle>(null);
  const listId = useId();
  const terms = query.trim().toLowerCase().split(/\s+/);
  const filtered = models.filter((model) => {
    const labels = [model.name, model.id, names.get(model.provider) ?? model.provider, model.provider].map(
      (label) => label.toLowerCase(),
    );
    return terms.every((term) => labels.some((label) => matches(label, term)));
  });
  const options: Option[] = filtered.map((model) => ({
    id: key(model),
    label: model.name,
    group: { id: model.provider, label: names.get(model.provider) ?? model.provider },
    content: (
      <span className="model-option-label">
        <strong>{caption(model, names, chosen, 'option')}</strong>
        {model.id !== model.name && <small>{model.id}</small>}
        <small>{t(model.input.includes('image') ? 'textImages' : 'textOnly')}</small>
      </span>
    ),
  }));
  if (clear && terms.every((term) => matches(emptyLabel.toLowerCase(), term)))
    options.unshift({ id: '', label: emptyLabel });
  let highlighted = options[0]?.id;
  if (cursor !== undefined && options.some((option) => option.id === cursor)) highlighted = cursor;
  else if (!query.trim() && options.some((option) => option.id === chosen)) highlighted = chosen;
  const selected = models.find((model) => key(model) === chosen);
  const controls: ModelMenuControls = { locked: !!disabled || signal.aborted, dismiss: close, reportFailure };
  useLayoutEffect(() => {
    if (pane) (paneRef.current?.querySelector<HTMLElement>('[autofocus]') ?? paneRef.current)?.focus();
    else (returnTo.current ?? input.current)?.focus();
  }, [pane]);
  const choose = (id: string) => {
    if (controls.locked || signal.aborted) return;
    const model = filtered.find((model) => key(model) === id);
    close();
    if (model) select({ provider: model.provider, id: model.id });
    else if (id === '') clear?.();
  };
  return (
    <>
      {pane && (
        <section
          ref={paneRef}
          role="dialog"
          aria-label={pane.title}
          tabIndex={-1}
          onKeyDownCapture={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            const first = paneRef.current?.querySelector('button, input, select, textarea, [tabindex="0"]');
            if (
              event.key === 'Escape' ||
              (event.key === 'Tab' &&
                event.shiftKey &&
                (event.target === paneRef.current || event.target === first))
            ) {
              event.preventDefault();
              event.stopPropagation();
              setPane(undefined);
            }
          }}
        >
          <Button variant="quiet" onClick={() => setPane(undefined)}>
            {t('backToModels')}
          </Button>
          <Slot name="conversation.input.model.pane" signal={signal} entryKey={pane.key} owner={controls} />
        </section>
      )}
      <div hidden={!!pane} className="model-menu">
        {selected && <div className="model-current">{caption(selected, names, chosen, 'menu')}</div>}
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
          aria-activedescendant={
            highlighted === undefined
              ? undefined
              : optionId(
                  listId,
                  options.findIndex((option) => option.id === highlighted),
                )
          }
          value={query}
          onChange={({ currentTarget }) => {
            setQuery(currentTarget.value);
            setCursor(undefined);
          }}
          onKeyDown={(event) => list.current?.keydown(event.nativeEvent)}
        />
        <OptionList
          id={listId}
          label={t('configuredModels')}
          className="model-results"
          focus="active-descendant"
          ref={list}
          items={options}
          {...(highlighted === undefined ? {} : { active: highlighted })}
          selected={chosen}
          onActiveChange={setCursor}
          onSelect={choose}
          onDismiss={close}
        />
        <OptionList
          role="menu"
          label={t('modelOptions')}
          className="model-extensions"
          focus="direct"
          autoFocus={false}
          onDismiss={close}
        >
          <Slot
            name="conversation.input.model.options"
            signal={signal}
            owner={{
              ...controls,
              openPane: (pane) => {
                if (controls.locked || signal.aborted) return;
                returnTo.current =
                  document.activeElement instanceof HTMLElement ? document.activeElement : input.current;
                setPane(pane);
              },
            }}
          />
        </OptionList>
        {!options.length && (
          <p className="hint" role="status">
            {t(models.length ? 'noMatches' : 'configureProvider')}
          </p>
        )}
      </div>
    </>
  );
}
