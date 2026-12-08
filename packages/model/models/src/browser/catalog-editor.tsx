import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Button, Icon, IconButton, closeOnBackdrop } from '@mini-harness/ui-components';
import { maxModelTokens, modelDefaults, type ProviderModelDefinition } from '../shared/pi-provider.ts';

interface Row {
  key: number;
  model: ProviderModelDefinition;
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
}: {
  catalog: CatalogDraft;
  change(value: CatalogDraft): void;
  newRows(models: readonly ProviderModelDefinition[]): Row[];
  actions: ReactNode;
}) {
  const { rows } = catalog;
  const [drag, setDrag] = useState<{ key: number; target?: number; before?: boolean }>();
  const root = useRef<HTMLDivElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const focus = useRef<number | 'add' | undefined>(undefined);

  function update(next: Row[]) {
    change({ rows: next, customized: true });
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
    return { target: Number(candidate.dataset.rowKey), before: event.clientY < rect.top + rect.height / 2 };
  }

  return (
    <section className="model-catalog-editor ui-stack">
      <div className="model-catalog-heading ui-row ui-wrap">
        <h3>Model catalog</h3>
        <div className="ui-actions">{actions}</div>
      </div>
      <div className="model-catalog-rows ui-stack" ref={root}>
        {rows.map((row, index) => (
          <ModelRow
            key={row.key}
            row={row}
            dragging={drag?.key === row.key}
            drop={drag?.target === row.key ? (drag.before ? 'before' : 'after') : undefined}
            change={(patch) =>
              update(
                rows.map((item) =>
                  item.key === row.key ? { ...item, model: { ...item.model, ...patch } } : item,
                ),
              )
            }
            remove={() => {
              focus.current = (rows[index + 1] ?? rows[index - 1])?.key ?? 'add';
              update(rows.filter((item) => item.key !== row.key));
            }}
            start={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag({ key: row.key });
            }}
            move={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                setDrag({ key: row.key, ...target(event, row.key) });
            }}
            end={(event) => {
              const destination = target(event, row.key);
              if (destination) {
                const next = rows.filter((item) => item.key !== row.key);
                next.splice(
                  next.findIndex((item) => item.key === destination.target) + (destination.before ? 0 : 1),
                  0,
                  row,
                );
                update(next);
              }
              setDrag(undefined);
            }}
            lost={() => setDrag(undefined)}
          />
        ))}
      </div>
      <Button
        variant="quiet"
        ref={add}
        onClick={() => {
          const added = newRows([{ id: '', name: '', ...modelDefaults, input: ['text'], reasoning: false }]);
          focus.current = added[0].key;
          update([...rows, ...added]);
        }}
      >
        Add model
      </Button>
    </section>
  );
}

function ModelRow({
  row: { key, model },
  dragging,
  drop,
  change,
  remove,
  start,
  move,
  end,
  lost,
}: {
  row: Row;
  dragging: boolean;
  drop?: 'before' | 'after';
  change(patch: Partial<ProviderModelDefinition>): void;
  remove(): void;
  start(event: PointerEvent<HTMLSpanElement>): void;
  move(event: PointerEvent<HTMLSpanElement>): void;
  end(event: PointerEvent<HTMLSpanElement>): void;
  lost(): void;
}) {
  const [expanded, setExpanded] = useState(!model.id);
  return (
    <div
      className="model-catalog-entry"
      role="group"
      aria-label="Model"
      data-row-key={key}
      data-dragging={dragging ? '' : undefined}
      data-drop={drop}
      onInvalid={() => setExpanded(true)}
    >
      <div className="model-catalog-row">
        <span
          className="model-catalog-drag"
          title="Drag to reorder"
          aria-label="Drag to reorder"
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={end}
          onLostPointerCapture={lost}
        >
          <Icon name={{ path: 'M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01' }} />
        </span>
        <input
          className="ui-input"
          aria-label="Model ID"
          placeholder="Model ID"
          maxLength={160}
          required
          value={model.id}
          onChange={(event) => change({ id: event.currentTarget.value })}
        />
        <input
          className="ui-input model-catalog-name"
          aria-label="Display name"
          placeholder="Display name"
          maxLength={160}
          value={model.name}
          onChange={(event) => change({ name: event.currentTarget.value })}
        />
        <IconButton
          name="chevron"
          label="Advanced model settings"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        />
        <IconButton name="trash" label="Remove model" onClick={remove} />
      </div>
      <div className="model-catalog-advanced ui-stack" hidden={!expanded}>
        <div className="model-catalog-grid">
          <label className="ui-field">
            Context window
            <input
              type="number"
              min={1}
              max={maxModelTokens}
              required
              value={Number.isNaN(model.contextWindow) ? '' : model.contextWindow}
              onChange={(event) => change({ contextWindow: event.currentTarget.valueAsNumber })}
            />
          </label>
          <label className="ui-field">
            Max output tokens
            <input
              type="number"
              min={1}
              max={maxModelTokens}
              required
              value={Number.isNaN(model.maxTokens) ? '' : model.maxTokens}
              onChange={(event) => change({ maxTokens: event.currentTarget.valueAsNumber })}
            />
          </label>
        </div>
        <div className="model-catalog-capabilities ui-row ui-wrap">
          <span>Input types</span>
          {(['text', 'image'] as const).map((type) => (
            <label key={type}>
              <input
                type="checkbox"
                checked={model.input.includes(type)}
                onChange={(event) =>
                  change({
                    input: event.currentTarget.checked
                      ? [...model.input, type]
                      : model.input.filter((item) => item !== type),
                  })
                }
              />
              {type === 'text' ? 'Text' : 'Image'}
            </label>
          ))}
        </div>
        <label className="ui-field ui-field-compact">
          Reasoning
          <input
            className="toggle"
            role="switch"
            type="checkbox"
            checked={model.reasoning}
            onChange={(event) => change({ reasoning: event.currentTarget.checked })}
          />
        </label>
      </div>
    </div>
  );
}

export function DiscoveryDialog({
  models,
  existing,
  cancel,
  apply,
}: {
  models: readonly ProviderModelDefinition[];
  existing: ReadonlySet<string>;
  cancel(): void;
  apply(models: readonly ProviderModelDefinition[]): void;
}) {
  const [query, setQuery] = useState('');
  const [selected, select] = useState(
    () => new Set(models.filter(({ id }) => !existing.size || existing.has(id)).map(({ id }) => id)),
  );
  const ref = useRef<HTMLDialogElement>(null);
  const visible = models.filter(({ id, name }) =>
    [id, name].some((value) => value.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const count = visible.filter(({ id }) => selected.has(id)).length;
  useLayoutEffect(() => {
    const node = ref.current!;
    closeOnBackdrop(node);
    node.showModal();
    return () => node.close();
  }, []);
  function toggle(ids: string[], checked: boolean) {
    const next = new Set(selected);
    for (const id of ids) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    select(next);
  }
  return (
    <dialog ref={ref} className="ui-dialog" aria-label="Select models" onClose={cancel}>
      <header className="ui-dialog-header">
        <h2>Select models</h2>
        <IconButton name="close" label="Close select models" onClick={cancel} />
      </header>
      <div className="ui-dialog-body ui-stack">
        <label className="ui-field">
          Search models
          <input
            type="search"
            autoComplete="off"
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
        <label className="discovery-all">
          <input
            type="checkbox"
            disabled={!visible.length}
            checked={visible.length > 0 && count === visible.length}
            ref={(node) => {
              if (node) node.indeterminate = count > 0 && count < visible.length;
            }}
            onChange={(event) =>
              toggle(
                visible.map(({ id }) => id),
                event.currentTarget.checked,
              )
            }
          />
          Select all
        </label>
        <div className="discovery-list ui-scroll">
          {visible.map((model) => (
            <label className="ui-field ui-field-compact" title={model.name} key={model.id}>
              {model.id}
              <input
                type="checkbox"
                checked={selected.has(model.id)}
                onChange={(event) => toggle([model.id], event.currentTarget.checked)}
              />
            </label>
          ))}
        </div>
        <footer className="ui-actions">
          <Button variant="quiet" onClick={cancel}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => apply(models.filter(({ id }) => selected.has(id)))}>
            Apply selection
          </Button>
        </footer>
      </div>
    </dialog>
  );
}
