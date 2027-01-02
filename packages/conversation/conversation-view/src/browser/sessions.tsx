import { orderList, useNavigationList } from './navigation-tree.ts';
import { useMemo, useState, type DragEvent } from 'react';
import css from './style.module.css';
import type { SessionSearchResult } from '@mini-harness/session-data';
import { Button, StateDot, type StateDotState } from '@mini-harness/ui-primitives';
import type { TranslateNS } from '@mini-harness/ui-slots';
import type { SessionSummary } from '@mini-harness/conversation-stream';
import { terminalResult } from '@mini-harness/conversation-stream';

export function useReorder(rows: readonly { id: string }[], enabled: boolean, save: (ids: string[]) => void) {
  const [drag, setDrag] = useState<{ id: string; target?: string; side?: 'before' | 'after' }>();
  return (id: string) => ({
    draggable: enabled && rows.length > 1,
    'data-dragging': drag?.id === id || undefined,
    'data-drop-side': drag?.target === id ? drag.side : undefined,
    onDragStart(event: DragEvent<HTMLDivElement>) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-mini-harness-row', id);
      setDrag({ id });
    },
    onDragOver(event: DragEvent<HTMLDivElement>) {
      if (!drag || drag.id === id) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const { top, height } = event.currentTarget.getBoundingClientRect();
      const side = event.clientY < top + height / 2 ? 'before' : 'after';
      if (drag.target !== id || drag.side !== side) setDrag({ id: drag.id, target: id, side });
    },
    onDragLeave(event: DragEvent<HTMLDivElement>) {
      if (
        drag?.target === id &&
        !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
      )
        setDrag({ id: drag.id });
    },
    onDrop(event: DragEvent<HTMLDivElement>) {
      if (!enabled || drag?.target !== id) return;
      event.preventDefault();
      setDrag(undefined);
      const ids = rows.map((row) => row.id);
      const from = ids.indexOf(drag.id);
      if (from < 0) return;
      ids.splice(from, 1);
      const to = ids.indexOf(id) + Number(drag.side === 'after');
      if (from === to) return;
      ids.splice(to, 0, drag.id);
      save(ids);
    },
    onDragEnd: () => setDrag(undefined),
  });
}

function highlight(text: string, start: number, end: number) {
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

export interface SessionTreeOptions {
  t: TranslateNS<'conversation'>;
  active: string | undefined;
  receipts: ReadonlyMap<string, string>;
  expanded: ReadonlySet<string>;
  selected: ReadonlySet<string> | undefined;
  eligible: ReadonlySet<string>;
  query: string;
  matches: ReadonlyMap<string, SessionSearchResult>;
  toggle(id: string): void;
  select(id: string, checked: boolean): void;
  activate(id: string): void;
  rename(item: SessionSummary): void;
  remove(item: SessionSummary): void;
}

export function SessionTree({
  children,
  options,
  parent = null,
}: {
  children: ReadonlyMap<string | null, SessionSummary[]>;
  options: SessionTreeOptions;
  parent?: string | null;
}) {
  const { t } = options;
  const siblings = children.get(parent) ?? [];
  const workspace = siblings[0]?.workspaceId;
  const [order, save] = useNavigationList(orderList(workspace, parent));
  const rank = useMemo(() => {
    if (!order.length) return;
    const result = new Map<string, number>();
    order.forEach((id, i) => result.set(id, i));
    return result;
  }, [order]);
  const rows = useMemo(
    () => (rank ? [...siblings].sort((a, b) => (rank.get(a.id) ?? -1) - (rank.get(b.id) ?? -1)) : siblings),
    [siblings, rank],
  );
  const drag = useReorder(rows, !options.selected && !options.query, save);
  return (
    <ul className={css['session-branch']!}>
      {rows.map((item) => {
        const active = item.id === options.active;
        const open = options.expanded.has(item.id) || Boolean(options.query);
        const hit = options.matches.get(item.id);
        const titleMatch = hit?.field === 'title' && hit.snippet === item.title;
        const start = !titleMatch && options.query ? item.title.toLowerCase().indexOf(options.query) : -1;
        let title: string | ReturnType<typeof highlight> = item.title;
        if (titleMatch) title = highlight(item.title, ...hit.match);
        else if (start >= 0) title = highlight(item.title, start, start + options.query.length);
        const result = terminalResult(item.run);
        const unread = result !== undefined && options.receipts.get(item.id) !== result;
        let status: { state: StateDotState; label: string } | undefined;
        if (item.waitingForUser) status = { state: 'warning', label: t('waiting') };
        else if (item.task) status = { state: 'ongoing', label: t('running') };
        else if (unread && item.run)
          status = { state: item.run.state === 'completed' ? 'done' : 'error', label: t(item.run.state) };
        const indicator = status && (
          <span
            className={css['session-indicator']!}
            role="img"
            aria-label={status.label}
            title={status.label}
          >
            <StateDot state={status.state} />
          </span>
        );
        const current = active ? 'page' : undefined;
        return (
          <li key={item.id} data-session-id={item.id}>
            <div {...drag(item.id)} className={css['session-row']! + (active ? ` ${css.active!}` : '')}>
              {children.has(item.id) && (
                <Button
                  size="sm"
                  id={'tree-' + item.id}
                  label={t(open ? 'collapseItem' : 'expandItem', { name: item.title })}
                  icon="chevron"
                  className={css['tree-button']!}
                  aria-expanded={open}
                  onClick={() => options.toggle(item.id)}
                />
              )}
              {options.selected ? (
                <>
                  <input
                    type="checkbox"
                    name="selected-sessions"
                    id={'select-' + item.id}
                    checked={options.selected.has(item.id)}
                    disabled={!options.eligible.has(item.id)}
                    aria-label={t('selectItem', { name: item.title })}
                    onChange={({ currentTarget }) => options.select(item.id, currentTarget.checked)}
                  />
                  <label htmlFor={'select-' + item.id}>
                    {indicator}
                    {title}
                  </label>
                </>
              ) : (
                <>
                  {indicator}
                  <Button
                    id={'session-' + item.id}
                    variant="ghost"
                    className={css['session-name']!}
                    title={item.title}
                    aria-current={current}
                    onClick={() => options.activate(item.id)}
                  >
                    <span>{title}</span>
                  </Button>
                  <div className={css['session-actions']!}>
                    <Button
                      size="sm"
                      id={'rename-' + item.id}
                      label={t('renameItem', { name: item.title })}
                      icon="edit"
                      onClick={() => options.rename(item)}
                    />
                    <Button
                      size="sm"
                      id={'delete-' + item.id}
                      label={t('deleteItem', { name: item.title })}
                      icon="trash"
                      onClick={() => options.remove(item)}
                    />
                  </div>
                </>
              )}
            </div>
            {hit?.field === 'message' && (
              <div className={css['session-match']!}>{highlight(hit.snippet, ...hit.match)}</div>
            )}
            {open && children.has(item.id) && (
              <SessionTree children={children} options={options} parent={item.id} />
            )}
          </li>
        );
      })}
    </ul>
  );
}
