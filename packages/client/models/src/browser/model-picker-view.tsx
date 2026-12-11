import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ModelChoice } from '@mini-harness/llm/vocabulary';
import { Button, Icon, optionIndex, usePopover, type FloatingOptions } from '@mini-harness/ui-components';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { ModelPickerProps, ModelPickerOutlets } from './api.ts';
import type { ModelDirectory } from '@mini-harness/models/providers';
import type { PropsLocale, SnapshotSelector } from '@mini-harness/ui-slots/browser/api';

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
  useCatalog,
  outlets,
  t,
  choice,
  select,
  clear,
  signal,
  emptyLabel,
  label,
  name,
  variant,
  disabled = false,
}: ModelPickerProps &
  PropsLocale<'models'> & {
    signal: AbortSignal;
    useCatalog: SnapshotSelector<ModelDirectory>;
    outlets: ModelPickerOutlets;
  }) {
  emptyLabel ??= t('chooseModel');
  const { models, providers } = useCatalog((value) => value);
  const { trigger, panel, show, hide, isOpen } = usePopover(signal, placement);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState<string>();
  const [pane, setPane] = useState<{ key: string; title: string }>();
  const [failure, reportFailure] = useState('');
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const returnTo = useRef<string>(undefined);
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
    if (!button?.checkVisibility({ visibilityProperty: true }) || button.matches(':disabled') || isOpen())
      return;
    setQuery('');
    setCursor(undefined);
    setPane(undefined);
    show();
    input.current?.focus();
  }
  useLayoutEffect(() => {
    if (!isOpen()) return;
    if (pane)
      (
        panel.current?.querySelector<HTMLElement>('[autofocus]') ??
        panel.current?.querySelector<HTMLElement>('[data-model-pane]')
      )?.focus();
    else {
      panel.current?.querySelector('.highlighted')?.scrollIntoView({ block: 'nearest' });
      if (returnTo.current !== undefined) {
        (
          panel.current?.querySelector<HTMLElement>(
            '[data-model-menu-pane="' + CSS.escape(returnTo.current) + '"]',
          ) ?? input.current
        )?.focus();
        returnTo.current = undefined;
      }
    }
  }, [query, cursor, pane]);
  const dismiss = () => {
    hide();
    trigger.current?.focus();
  };
  const controls = { locked: disabled || signal.aborted, dismiss, reportFailure };
  function back() {
    returnTo.current = pane!.key;
    setPane(undefined);
  }
  function caption(model: ModelDirectory['models'][number], placement: 'trigger' | 'option') {
    return (
      <Slot
        outlet={outlets.label}
        owner={{
          provider: { id: model.provider, name: provider(model.provider) },
          model,
          placement,
          selected: key(model) === chosen,
        }}
        fallback={model.name}
      />
    );
  }
  function choose(model?: ModelChoice) {
    hide();
    trigger.current?.focus();
    if (signal.aborted || trigger.current?.matches(':disabled')) return;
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
        className={'ui-option' + (id === highlighted ? ' highlighted' : '')}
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
        {...(variant === undefined ? {} : { variant })}
        ref={trigger}
        name={name}
        disabled={disabled}
        className="ui-select-trigger"
        aria-haspopup="listbox"
        aria-controls={listId + '-picker'}
        aria-label={label ?? (selected ? t('modelLabel', { name: selected.name }) : emptyLabel)}
        title={selected ? provider(selected.provider) + ' / ' + selected.id : ''}
        onClick={() => (isOpen() ? hide() : open())}
        onKeyDown={(event) => {
          if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault();
            open();
          }
        }}
      >
        <span className="ui-truncate">
          {selected ? caption(selected, 'trigger') : choice?.id || emptyLabel}
        </span>
        <Icon name="chevron" />
      </Button>
      <div
        ref={panel}
        id={listId + '-picker'}
        className="ui-popover ui-options model-picker"
        popover="auto"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) hide();
        }}
        onKeyDownCapture={(event) => {
          if (
            pane &&
            (event.key === 'Escape' ||
              (event.key === 'Tab' &&
                event.shiftKey &&
                event.target === event.currentTarget.querySelector('button')))
          ) {
            event.preventDefault();
            event.stopPropagation();
            back();
          }
        }}
      >
        {pane ? (
          <section role="dialog" aria-label={pane.title} data-model-pane tabIndex={-1}>
            <Button variant="quiet" onClick={back}>
              {t('backToModels')}
            </Button>
            <Slot outlet={outlets.pane} entryKey={pane.key} owner={controls} />
          </section>
        ) : (
          <>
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
                } else {
                  const next = optionIndex(
                    event.key,
                    highlighted === undefined ? -1 : keys.indexOf(highlighted),
                    keys.length,
                  );
                  if (next !== undefined) {
                    event.preventDefault();
                    setCursor(keys[next]);
                  }
                }
              }}
            />
            <div id={listId} className="model-results" role="listbox" aria-label={t('configuredModels')}>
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
                        <strong>{caption(model, 'option')}</strong>
                        {model.id !== model.name && <small>{model.id}</small>}
                        <small>{t(model.input.includes('image') ? 'textImages' : 'textOnly')}</small>
                      </span>,
                    ),
                  )}
                </div>
              ))}
            </div>
            <div
              role="menu"
              className="model-extensions"
              aria-label={t('modelOptions')}
              onKeyDown={(event) => {
                const items = Array.from(
                  event.currentTarget.querySelectorAll<HTMLButtonElement>(
                    '[role="menuitem"], [role="menuitemradio"], [role="switch"]',
                  ),
                ).filter((node) => !node.matches(':disabled, [aria-disabled="true"]'));
                const index = optionIndex(
                  event.key,
                  items.indexOf(document.activeElement as HTMLButtonElement),
                  items.length,
                );
                if (index !== undefined) {
                  event.preventDefault();
                  items[index]?.focus();
                }
              }}
            >
              <Slot outlet={outlets.options} owner={{ ...controls, openPane: setPane }} />
            </div>
            {!keys.length && (
              <p className="model-empty hint" role="status">
                {t(configured.length ? 'noMatches' : 'configureProvider')}
              </p>
            )}
          </>
        )}
        {failure && (
          <p role="alert" className="form-error">
            {failure}
          </p>
        )}
      </div>
    </div>
  );
}
