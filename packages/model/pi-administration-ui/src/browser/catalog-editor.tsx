import css from './style.module.css';
import { thinkingLevels } from '@mini-harness/llm';
import type { TranslateNS } from '@mini-harness/ui-slots';
import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Input, Button, Checkbox, Modal } from '@mini-harness/ui-primitives';
import {
  maxModelTokens,
  modelDefaults,
  type ProviderModelDefinition,
} from '@mini-harness/pi-administration/shared';

interface Row {
  key: number;
  model: ProviderModelDefinition;
}

interface Drop {
  key: number;
  position: 'before' | 'after';
}

interface Drag {
  pointer: number;
  key: number;
  drop?: Drop;
}

export interface CatalogDraft {
  rows: Row[];
  customized: boolean;
}

export function CatalogEditor({
  catalog,
  change,
  newRows,
  actions,
  t,
}: {
  catalog: CatalogDraft;
  change(value: CatalogDraft): void;
  newRows(models: readonly ProviderModelDefinition[]): Row[];
  actions: ReactNode;
  t: TranslateNS<'providers'>;
}) {
  const { rows } = catalog;
  const [drag, setDrag] = useState<Drag>();
  const root = useRef<HTMLDivElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const focus = useRef<number | 'add' | undefined>(undefined);

  function update(next: Row[]) {
    change({ rows: next, customized: true });
  }

  function replace(index: number, ...replacement: Row[]) {
    const next = [...rows];
    next.splice(index, 1, ...replacement);
    update(next);
  }

  useLayoutEffect(() => {
    if (focus.current === undefined) return;
    if (focus.current === 'add') add.current?.focus();
    else
      root.current?.querySelector<HTMLInputElement>('[data-row-key="' + focus.current + '"] input')?.focus();
    focus.current = undefined;
  }, [rows]);

  function target(event: PointerEvent, key: number) {
    const candidate = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-row-key]');
    if (!candidate || candidate.parentElement !== root.current || Number(candidate.dataset.rowKey) === key)
      return;
    const rect = candidate.getBoundingClientRect();
    return {
      key: Number(candidate.dataset.rowKey),
      position: event.clientY < rect.top + rect.height / 2 ? 'before' : 'after',
    } satisfies Drop;
  }

  function start(event: PointerEvent) {
    const handle = (event.target as Element).closest<HTMLElement>(`.${css['model-catalog-drag']!}`);
    if (!handle || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    setDrag({
      pointer: event.pointerId,
      key: Number(handle.closest<HTMLElement>('[data-row-key]')!.dataset.rowKey),
    });
  }

  function move(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    const drop = target(event, drag.key);
    if (drop?.key !== drag.drop?.key || drop?.position !== drag.drop?.position)
      setDrag({ pointer: drag.pointer, key: drag.key, ...(drop && { drop }) });
  }

  function end(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    const destination = target(event, drag.key);
    const index = rows.findIndex(({ key }) => key === drag.key);
    if (destination && index >= 0) {
      const next = [...rows];
      const [row] = next.splice(index, 1);
      next.splice(
        next.findIndex(({ key }) => key === destination.key) + Number(destination.position === 'after'),
        0,
        row!,
      );
      update(next);
    }
    setDrag(undefined);
  }

  return (
    <section className={css['model-catalog-editor']!}>
      <div className={css['model-catalog-heading']!}>
        <h3>{t('modelCatalog')}</h3>
        <div>{actions}</div>
      </div>
      <div
        className={css['catalog-rows']!}
        ref={root}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onLostPointerCapture={(event) => {
          if (drag?.pointer === event.pointerId) setDrag(undefined);
        }}
      >
        {rows.map((row, index) => (
          <ModelRow
            key={row.key}
            t={t}
            row={row}
            drag={drag}
            change={(model) => replace(index, { ...row, model })}
            remove={() => {
              focus.current = (rows[index + 1] ?? rows[index - 1])?.key ?? 'add';
              replace(index);
            }}
          />
        ))}
      </div>
      <Button
        variant="ghost"
        ref={add}
        onClick={() => {
          const added = newRows([{ id: '', name: '', ...modelDefaults, input: ['text'] }]);
          focus.current = added[0]?.key ?? 'add';
          update([...rows, ...added]);
        }}
      >
        {t('addModel')}
      </Button>
    </section>
  );
}

function ModelRow({
  row: { key, model },
  drag,
  change,
  remove,
  t,
}: {
  row: Row;
  drag: Drag | undefined;
  change(model: ProviderModelDefinition): void;
  remove(): void;
  t: TranslateNS<'providers'>;
}) {
  const [expanded, setExpanded] = useState(!model.id);
  const { thinkingLevels: levels, ...inherited } = model;
  return (
    <div
      className={css['model-catalog-entry']!}
      role="group"
      aria-label={t('model')}
      data-row-key={key}
      data-dragging={drag?.key === key ? '' : undefined}
      data-drop={drag?.drop?.key === key ? drag.drop.position : undefined}
      onInvalid={() => setExpanded(true)}
    >
      <div className={css['model-catalog-row']!}>
        <span
          className={css['model-catalog-drag']!}
          title={t('dragToReorder')}
          aria-label={t('dragToReorder')}
        >
          <svg width="16" height="16" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="3" r="1.25" />
            <circle cx="11" cy="3" r="1.25" />
            <circle cx="5" cy="8" r="1.25" />
            <circle cx="11" cy="8" r="1.25" />
            <circle cx="5" cy="13" r="1.25" />
            <circle cx="11" cy="13" r="1.25" />
          </svg>
        </span>
        <Input
          aria-label={t('modelId')}
          placeholder={t('modelId')}
          maxLength={160}
          required
          value={model.id}
          onChange={(event) => change({ ...model, id: event.currentTarget.value })}
        />
        <Input
          className={css['model-catalog-name']!}
          aria-label={t('displayName')}
          placeholder={t('displayName')}
          maxLength={160}
          value={model.name}
          onChange={(event) => change({ ...model, name: event.currentTarget.value })}
        />
        <Button
          icon="chevron"
          label={t('advancedModelSettings')}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        />
        <Button icon="trash" label={t('removeModel')} onClick={remove} />
      </div>
      <div className={css['model-catalog-advanced']!} hidden={!expanded}>
        <div className={css['model-catalog-grid']!}>
          {(
            [
              ['contextWindow', 'contextWindow'],
              ['maxTokens', 'maxOutputTokens'],
            ] as const
          ).map(([field, label]) => (
            <label key={field}>
              {t(label)}
              <Input
                type="number"
                min={1}
                max={maxModelTokens}
                required
                value={Number.isNaN(model[field]) ? '' : model[field]}
                onChange={(event) => change({ ...model, [field]: event.currentTarget.valueAsNumber })}
              />
            </label>
          ))}
        </div>
        <div className={css['model-catalog-capabilities']!}>
          <span>{t('inputTypes')}</span>
          {(['text', 'image'] as const).map((type) => (
            <Checkbox
              key={type}
              label={t(type === 'text' ? 'inputText' : 'inputImage')}
              checked={model.input.includes(type)}
              onChange={(checked) =>
                change({
                  ...model,
                  input: checked ? [...model.input, type] : model.input.filter((item) => item !== type),
                })
              }
            />
          ))}
        </div>
        <div className={css['model-catalog-capabilities']!}>
          <Checkbox
            label={t('customizeLevels')}
            checked={levels !== undefined}
            onChange={(checked) => change(checked ? { ...model, thinkingLevels: {} } : inherited)}
          />
          {levels && (
            <>
              <span>{t('levelHint')}</span>
              {thinkingLevels.map((level) => (
                <Checkbox
                  key={level}
                  label={level}
                  checked={levels[level] !== undefined}
                  onChange={(checked) => {
                    const next = { ...levels };
                    if (checked) next[level] = level;
                    else delete next[level];
                    change({ ...model, thinkingLevels: next });
                  }}
                />
              ))}
            </>
          )}
        </div>
        {levels &&
          thinkingLevels.map(
            (level) =>
              levels[level] !== undefined && (
                <label key={level}>
                  {level}
                  <Input
                    required={level !== 'off'}
                    placeholder={level === 'off' ? t('nativeOff') : level}
                    value={levels[level] ?? ''}
                    onChange={({ currentTarget: { value } }) =>
                      change({
                        ...model,
                        thinkingLevels: { ...levels, [level]: level === 'off' && !value ? null : value },
                      })
                    }
                  />
                </label>
              ),
          )}
      </div>
    </div>
  );
}

export function DiscoveryDialog({
  models,
  existing,
  cancel,
  apply,
  t,
}: {
  models: readonly ProviderModelDefinition[];
  existing: ReadonlySet<string>;
  cancel(): void;
  apply(models: readonly ProviderModelDefinition[]): void;
  t: TranslateNS<'providers'>;
}) {
  const [query, setQuery] = useState('');
  const [selected, select] = useState(
    () => new Set(models.filter(({ id }) => !existing.size || existing.has(id)).map(({ id }) => id)),
  );
  const term = query.trim().toLowerCase();
  const visible = term
    ? models.filter(({ id, name }) => id.toLowerCase().includes(term) || name.toLowerCase().includes(term))
    : models;
  const count = visible.reduce((n, { id }) => n + Number(selected.has(id)), 0);
  function toggle(models: readonly ProviderModelDefinition[], checked: boolean) {
    const next = new Set(selected);
    for (const { id } of models) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    select(next);
  }
  return (
    <Modal
      open
      title={t('selectModels')}
      closeLabel={t('close')}
      onClose={cancel}
      contentClassName={css.discovery!}
    >
      <label>
        {t('searchModels')}
        <Input
          type="search"
          autoComplete="off"
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </label>
      <Checkbox
        label={t('selectAll')}
        disabled={!visible.length}
        checked={visible.length > 0 && count === visible.length}
        indeterminate={count > 0 && count < visible.length}
        onChange={(checked) => toggle(visible, checked)}
      />
      <div className={css['discovery-list']!}>
        {visible.map((model) => (
          <label title={model.name} key={model.id}>
            {model.id}
            <input
              type="checkbox"
              checked={selected.has(model.id)}
              onChange={(event) => toggle([model], event.currentTarget.checked)}
            />
          </label>
        ))}
      </div>
      <footer>
        <Button variant="ghost" onClick={cancel}>
          {t('cancel')}
        </Button>
        <Button variant="primary" onClick={() => apply(models.filter(({ id }) => selected.has(id)))}>
          {t('applySelection')}
        </Button>
      </footer>
    </Modal>
  );
}
