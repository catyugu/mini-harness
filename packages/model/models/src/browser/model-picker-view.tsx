import css from './style.module.css';
import { useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import type {
  ModelChoice,
  ModelOptions,
  ModelSelection,
  ModelSummary,
  ResolvedModelOptions,
  ThinkingLevel,
} from '@mini-harness/llm';
import { Button, Icon, Input, Menu, MenuGroup, MenuItemButton } from '@mini-harness/ui-primitives';
import { defaultModel, resolveThinking } from '@mini-harness/model-selection/shared';
import type { PropsLocale, RenderSlot } from '@mini-harness/ui-slots';
import type { ModelPickerHandle, ModelMenuPaneRef } from '../client.ts';

type Pane = 'closed' | 'root' | 'models' | 'thinking' | ModelMenuPaneRef;
type ModelSlots = 'conversation.model.label' | 'conversation.model.options' | 'conversation.model.pane';
const key = ({ provider, id }: ModelSelection) => JSON.stringify([provider, id]);
const thinkingLabels: Record<ThinkingLevel, string> = {
  off: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
};
const thinkingLabel = (level: ThinkingLevel | null) => (level ? thinkingLabels[level] : 'Default');

/** The composer owns its root/model/effort/detail panes; extensions contribute ordinary slots. */
export function ModelPicker({
  models,
  options,
  previous,
  recent,
  select,
  think,
  locked,
  signal,
  ref,
  renderSlot,
  t,
  formatError,
}: PropsLocale<'models'> & { renderSlot: RenderSlot<ModelSlots> } & {
  models: readonly ModelSummary[];
  options: Readonly<ModelOptions>;
  previous: ResolvedModelOptions | undefined;
  recent: ModelChoice | undefined;
  select(model: ModelSummary): void;
  think(level: ThinkingLevel | null): void;
  locked: boolean;
  signal: AbortSignal;
  ref?: Ref<ModelPickerHandle>;
}) {
  const [active, setPane] = useState<Pane>('closed');
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState<string>();
  const [notice, setNotice] = useState('');
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const { provider, configured } = useMemo(() => {
    const names = new Map(models.map(({ provider, providerName }) => [provider, providerName ?? provider]));
    const provider = (id: string) => names.get(id) ?? id;
    const sorted = models
      .filter((model) => model.configured)
      .sort(
        (a, b) =>
          provider(a.provider).localeCompare(provider(b.provider)) ||
          a.provider.localeCompare(b.provider) ||
          a.name.localeCompare(b.name),
      );
    return { provider, configured: new Map(sorted.map((model) => [key(model), model])) };
  }, [models]);
  const selected = defaultModel(options.model, previous?.model, recent, (choice) =>
    configured.get(key(choice)),
  );
  const choice = selected ?? options.model;
  const levels = selected?.thinkingLevels ?? [];
  const effort = selected && resolveThinking(selected, options.thinkingLevel, previous?.thinkingLevel);
  const thinking = typeof effort === 'object' ? (effort.thinkingLevel ?? null) : null;
  const pane = active === 'thinking' && !levels.length ? 'root' : active;
  const open = pane !== 'closed';
  const { keys, groups } = useMemo(() => {
    const keys: string[] = [];
    const groups = new Map<string, [string, ModelSummary][]>();
    if (pane === 'models') {
      const terms = query.trim().toLowerCase().split(/\s+/);
      for (const entry of configured) {
        const [id, model] = entry;
        if (
          query &&
          !terms.every((term) =>
            [model.name, model.id, provider(model.provider), model.provider].some((label) =>
              label.toLowerCase().includes(term),
            ),
          )
        )
          continue;
        keys.push(id);
        const group = groups.get(model.provider);
        if (group) group.push(entry);
        else groups.set(model.provider, [entry]);
      }
    }
    return { keys, groups };
  }, [pane, query, configured, provider]);
  const chosen = selected && key(selected);
  let highlighted = keys[0];
  if (cursor && keys.includes(cursor)) highlighted = cursor;
  else if (chosen && keys.includes(chosen)) highlighted = chosen;
  const label = (model: ModelSummary, placement: 'trigger' | 'menu' | 'option') =>
    renderSlot(
      'conversation.model.label',
      {
        provider: { id: model.provider, name: provider(model.provider) },
        model,
        placement,
        selected: model === selected,
      },
      { fallback: model.name },
    );
  const name = selected?.name ?? choice?.id ?? (choice ? provider(choice.provider) : t('chooseModel'));
  const caption = selected ? label(selected, 'trigger') : name;
  const dismiss = () => setPane('closed');
  function show(next: Pane = 'root') {
    if (locked || signal.aborted) return;
    setPane(next);
    setQuery('');
    setCursor(undefined);
  }
  useImperativeHandle(ref, () => ({ open: () => show('models') }));
  useLayoutEffect(() => {
    if (!open) return;
    const mobile = matchMedia('(pointer: coarse)').matches;
    if (pane === 'models' && !mobile) input.current?.focus();
    else
      (
        body.current?.querySelector<HTMLElement>('[aria-checked="true"], [data-model-root], [autofocus]') ??
        body.current
      )?.focus();
  }, [pane, open]);
  function choose(model: ModelSummary) {
    if (locked || signal.aborted) return;
    dismiss();
    try {
      select(model);
    } catch (error) {
      setNotice(formatError(error));
    }
  }
  const back = () => setPane('root');
  const controls = { locked, dismiss, reportFailure: setNotice };
  let title: string;
  if (pane === 'closed' || pane === 'root') title = t('chooseModel');
  else if (pane === 'models') title = t('configuredModels');
  else if (pane === 'thinking') title = t('thinking');
  else title = pane.title;
  return (
    <div className={css['model-picker-control']}>
      <Menu
        open={open}
        onClose={dismiss}
        side="top"
        align="end"
        label={title}
        listClassName={css['model-picker']!}
        anchor={
          <Button
            variant="toolbar"
            className={css['model-select']}
            aria-label={choice ? t('modelLabel', { name }) : t('chooseModel')}
            aria-expanded={open}
            aria-haspopup="menu"
            disabled={locked}
            onClick={() => (open ? dismiss() : show())}
          >
            <span>{caption}</span>
            {levels.length > 0 && <small>{thinkingLabel(thinking)}</small>}
            <Icon name="chevron" />
          </Button>
        }
      >
        <div
          ref={body}
          className={css['model-pane']}
          tabIndex={-1}
          data-model-pane={typeof pane === 'string' ? pane : pane.key}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (pane !== 'root' && (event.key === 'Escape' || (event.key === 'Tab' && event.shiftKey))) {
              event.preventDefault();
              back();
            }
          }}
        >
          {pane !== 'root' && (
            <MenuItemButton onClick={back}>
              <Icon name="chevron" />
              {t('back')}
            </MenuItemButton>
          )}
          {pane === 'root' && (
            <>
              <MenuItemButton className={css['model-setting']} data-model-root onClick={() => show('models')}>
                <span>{t('model')}</span>
                <span className={css['model-value']}>{selected ? label(selected, 'menu') : name}</span>
                <Icon name="chevron" />
              </MenuItemButton>
              {levels.length > 0 && (
                <MenuItemButton className={css['model-setting']} onClick={() => show('thinking')}>
                  <span>{t('thinking')}</span>
                  <span className={css['model-value']}>{thinkingLabel(thinking)}</span>
                  <Icon name="chevron" />
                </MenuItemButton>
              )}
              {renderSlot('conversation.model.options', { ...controls, openPane: (pane) => setPane(pane) })}
            </>
          )}
          {pane === 'models' && (
            <>
              <Input
                ref={input}
                className={css['model-search']}
                type="search"
                role="combobox"
                aria-label={t('searchModels')}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-expanded
                aria-activedescendant={
                  highlighted ? listId + '-' + encodeURIComponent(highlighted) : undefined
                }
                placeholder={t('searchModels')}
                value={query}
                onChange={({ currentTarget }) => {
                  setQuery(currentTarget.value);
                  setCursor(undefined);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || !keys.length) return;
                  if (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) {
                    event.preventDefault();
                    const model = highlighted && configured.get(highlighted);
                    if (model) choose(model);
                  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    const index = highlighted ? keys.indexOf(highlighted) : 0;
                    const next =
                      keys[(index + (event.key === 'ArrowDown' ? 1 : -1) + keys.length) % keys.length];
                    setCursor(next);
                    if (next)
                      document
                        .getElementById(listId + '-' + encodeURIComponent(next))
                        ?.scrollIntoView({ block: 'nearest' });
                  }
                }}
              />
              <div id={listId} className={css['model-results']}>
                {[...groups].map(([providerId, entries]) => (
                  <MenuGroup key={providerId} label={provider(providerId)}>
                    {entries.map(([id, model]) => (
                      <MenuItemButton
                        key={id}
                        id={listId + '-' + encodeURIComponent(id)}
                        className={css['model-option']}
                        role="menuitemradio"
                        aria-checked={model === selected}
                        data-highlighted={id === highlighted || undefined}
                        disabled={locked}
                        onPointerMove={() => setCursor(id)}
                        onClick={() => choose(model)}
                      >
                        <span>
                          <strong>{label(model, 'option')}</strong>
                          {model.id !== model.name && <small>{model.id}</small>}
                          <small>{t(model.input.includes('image') ? 'textImages' : 'textOnly')}</small>
                        </span>
                      </MenuItemButton>
                    ))}
                  </MenuGroup>
                ))}
              </div>
              {!keys.length && <p role="status">{t(configured.size ? 'noMatches' : 'configureProvider')}</p>}
            </>
          )}
          {pane === 'thinking' && (
            <>
              {[null, ...levels].map((level) => (
                <MenuItemButton
                  key={level ?? 'default'}
                  role="menuitemradio"
                  aria-checked={level === thinking}
                  disabled={locked}
                  onClick={() => {
                    if (signal.aborted || locked) return;
                    dismiss();
                    think(level);
                  }}
                >
                  {thinkingLabel(level)}
                </MenuItemButton>
              ))}
            </>
          )}
          {typeof pane === 'object' &&
            renderSlot('conversation.model.pane', controls, { entryKey: pane.key })}
        </div>
      </Menu>
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
