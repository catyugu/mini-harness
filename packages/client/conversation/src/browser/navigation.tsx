import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SessionSearchResult } from '@mini-harness/sessions/identity';
import type { SlotViewProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { DialogViewProps } from '@mini-harness/ui-layout/browser/api';
import type { Context } from 'mini-harness/cordis';
import type { SessionSummary } from '@mini-harness/conversation/stream';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { ClientSessions } from './session-data/api.ts';
import { Button, Icon, IconButton, usePopover, type FloatingOptions } from '@mini-harness/ui-components';
import { en, zh } from './locale.ts';
import { workspaceDialogs } from './workspace/dialogs.tsx';
import { sessionHierarchy, workspaceTree } from './navigation-tree.ts';
import { SessionTree, type SessionTreeOptions } from './sessions.tsx';

const collapseKey = 'mini-harness-collapsed-workspaces';
const menuPlacement: FloatingOptions = {};

function WorkspaceActions({
  record,
  renameWorkspace,
  removeWorkspace,
  t,
  signal,
  report,
  create,
}: {
  record: WorkspaceRecord;
  renameWorkspace(record: WorkspaceRecord): void;
  removeWorkspace(record: WorkspaceRecord): Promise<void>;
  t: TranslateNS<'conversation'>;
  signal: AbortSignal;
  report(error: unknown): void;
  create(): void;
}) {
  const anchor = usePopover(signal, menuPlacement);
  const rename = useRef<HTMLButtonElement>(null);
  return (
    <div className="workspace-actions">
      <IconButton
        id={'workspace-more-' + record.id}
        ref={anchor.trigger}
        className="workspace-more"
        label={t('actionsFor', { name: record.name })}
        name="ellipsis"
        aria-haspopup="menu"
        aria-expanded={false}
        onClick={() => {
          if (anchor.isOpen()) anchor.hide();
          else {
            anchor.show();
            rename.current?.focus({ preventScroll: true });
          }
        }}
      />
      <IconButton
        id={'workspace-new-' + record.id}
        label={t('newIn', { name: record.name })}
        name="new-chat"
        onClick={() => {
          anchor.hide();
          create();
        }}
      />
      <div
        ref={anchor.panel}
        className="ui-popover workspace-menu"
        popover="auto"
        role="menu"
        aria-label={t('workspaceActions')}
      >
        <Button
          ref={rename}
          variant="quiet"
          role="menuitem"
          onClick={() => {
            anchor.hide();
            if (!signal.aborted) renameWorkspace(record);
          }}
        >
          <Icon name="edit" />
          {t('rename')}
        </Button>
        <Button
          variant="quiet"
          role="menuitem"
          data-danger="true"
          onClick={() => {
            anchor.hide();
            if (!signal.aborted) void removeWorkspace(record).catch(report);
          }}
        >
          <Icon name="trash" />
          {t('deleteWorkspace')}
        </Button>
      </div>
    </div>
  );
}

interface WorkspaceBranch {
  record: WorkspaceRecord;
  conversations: ReturnType<typeof sessionHierarchy>;
  children: WorkspaceBranch[];
}

type Drag = { id: string; target?: string; side?: 'before' | 'after' };

export function sessionNavigation(ctx: Context) {
  const {
    miniSelection: state,
    miniSessions: sessionStore,
    miniWorkspaces: workspaceStore,
    miniDialogs,
    miniLayout: layout,
    miniPages: pages,
  } = ctx;
  const workspace = workspaceDialogs(ctx, sessionStore.getSnapshot);
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const t = ctx.locale.bind('conversation');
  function selectWorkspace(id: string, draft = false) {
    state.selectWorkspace(id);
    if (draft) state.clearConversation();
    pages.open();
    layout.closeDrawer();
    if (draft) ctx.emit('composer/focus');
  }

  const rename = miniDialogs.create<SessionSummary>(
    { en: en.renameConversation, zh: zh.renameConversation },
    ctx.miniSlots.bind(
      (owner: DialogViewProps<SessionSummary>) => ({
        save: (title: string) => sessionStore.rename(owner.data.id, title),
      }),
      function Rename({ data, close, signal, save, t, formatError }) {
        const [title, setTitle] = useState(data.title);
        const [status, setStatus] = useState<unknown>();
        const [saving, setSaving] = useState(false);
        const input = useRef<HTMLInputElement>(null);
        useEffect(() => input.current?.select(), []);
        return (
          <form
            className="workspace-form"
            onSubmit={async (event) => {
              event.preventDefault();
              if (signal.aborted || saving) return;
              setSaving(true);
              try {
                await save(title);
                if (!signal.aborted) close();
              } catch (error) {
                if (!signal.aborted) setStatus(error);
              } finally {
                if (!signal.aborted) setSaving(false);
              }
            }}
          >
            <label className="ui-field">
              <span>{t('title')}</span>
              <input
                ref={input}
                name="title"
                required
                maxLength={140}
                value={title}
                onChange={({ currentTarget }) => setTitle(currentTarget.value)}
              />
            </label>
            <p className="form-error" role="status">
              {status === undefined ? '' : formatError(status)}
            </p>
            <Button type="submit" variant="primary" disabled={saving}>
              {t('rename')}
            </Button>
          </form>
        );
      },
      'conversation',
    ),
  );

  const searches = new WeakMap<AbortSignal, ReturnType<typeof createSearch>>();
  function createSearch(signal: AbortSignal) {
    let value: ReadonlyMap<string, SessionSearchResult> = new Map();
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const listeners = new Set<() => void>();
    const notify = () => {
      for (const listener of listeners) {
        try {
          listener();
        } catch (error) {
          ctx.logger.error(error);
        }
      }
    };
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        request?.abort();
        listeners.clear();
      },
      { once: true },
    );
    return {
      getSnapshot: () => value,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      search(text: string) {
        clearTimeout(timer);
        request?.abort();
        value = new Map();
        notify();
        if (signal.aborted || text.trim().length < 2) return;
        request = new AbortController();
        const lifetime = AbortSignal.any([signal, request.signal]);
        timer = setTimeout(() => {
          void sessionStore.search(text.trim(), lifetime).then(
            (hits) => {
              if (!lifetime.aborted) {
                value = new Map(hits.map((hit) => [hit.id, hit]));
                notify();
              }
            },
            (error) => {
              if (!lifetime.aborted) report(error);
            },
          );
        }, 250);
      },
    };
  }

  ctx.miniSlots.register(
    'sidebar.navigation',
    ctx.miniSlots.bind(
      (owner: SlotViewProps) => {
        let search = searches.get(owner.signal);
        if (!search) {
          search = createSearch(owner.signal);
          searches.set(owner.signal, search);
        }
        return {
          hooks: {
            sessions: sessionStore,
            receipts: sessionStore.receipts,
            workspaces: workspaceStore,
            selection: state,
            matches: search,
          },
          search: search.search,
          selectWorkspace,
          report,
          renameWorkspace: workspace.rename,
          removeWorkspace: workspace.remove,
          activate(id: string) {
            if (!owner.signal.aborted) {
              state.selectConversation(id);
              pages.open();
              layout.closeDrawer();
            }
          },
          rename: rename.open,
          async remove(item: SessionSummary) {
            if (
              await miniDialogs.confirm(t('deleteConversationConfirm', { name: item.title }), {
                title: t('deleteConversation'),
                signal: owner.signal,
              })
            )
              await state.removeConversations([item.id]);
          },
          reorder: (order: string[]) => workspaceStore.reorder(order),
          addWorkspace: (added: (record: WorkspaceRecord) => void) =>
            workspace.open(workspaceStore.find(state.selectedWorkspace ?? ''), added),
          exportSelection: (ids: string[]) => exportSessions(sessionStore, ids, owner.signal),
          async removeSelection(ids: string[]) {
            const confirmed = await miniDialogs.confirm(
              t('deleteConversationsConfirm', { count: ids.length }),
              { title: t('deleteConversations'), signal: owner.signal },
            );
            if (confirmed) await state.removeConversations(ids);
            return confirmed;
          },
        };
      },
      function Navigation({
        signal,
        useSessions,
        useReceipts,
        useWorkspaces,
        useSelection,
        useMatches,
        search: searchQuery,
        selectWorkspace,
        report,
        renameWorkspace,
        removeWorkspace,
        activate,
        rename,
        remove,
        reorder: reorderWorkspaces,
        addWorkspace,
        exportSelection,
        removeSelection,
        t,
      }) {
        const sessions = useSessions((value) => value);
        const receipts = useReceipts((value) => value);
        const workspaces = useWorkspaces((value) => value);
        const selectedLocation = useSelection((value) => value);
        const visit = selectedLocation.sessionId;
        const matches = useMatches((value) => value);
        const { children, grouped, labels, parents } = workspaceTree(workspaces, sessions);
        const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
        const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
          () => new Set(JSON.parse(localStorage.getItem(collapseKey) ?? '[]')),
        );
        const [selection, setSelection] = useState<ReadonlySet<string>>();
        const [searching, setSearching] = useState(false);
        const [query, setQuery] = useState('');
        const [drag, setDrag] = useState<Drag>();
        const search = useRef<HTMLInputElement>(null);
        const searchToggle = useRef<HTMLButtonElement>(null);
        const initialVisit = useRef(visit);

        function revealWorkspace(id: string, currentParents = parents) {
          setCollapsed((prior) => {
            const next = new Set(prior);
            for (let cursor: string | undefined = id; cursor; cursor = currentParents.get(cursor))
              next.delete(cursor);
            return next.size === prior.size ? prior : next;
          });
        }
        useEffect(() => localStorage.setItem(collapseKey, JSON.stringify([...collapsed])), [collapsed]);
        useLayoutEffect(() => {
          const item = sessions.find((item) => item.id === selectedLocation.sessionId);
          if (!item) return;
          if (visit !== initialVisit.current && item.workspaceId) revealWorkspace(item.workspaceId);
          setExpanded((prior) => {
            const next = new Set(prior);
            for (
              let parent = item.ownerId;
              parent;
              parent = sessions.find((item) => item.id === parent)?.ownerId ?? null
            )
              next.add(parent);
            return next.size === prior.size ? prior : next;
          });
        }, [visit]);
        useLayoutEffect(() => {
          if (searching) search.current?.focus();
        }, [searching]);
        const term = query.trim().toLowerCase();
        const visible: SessionSummary[] = [];
        function branches(parent?: string): WorkspaceBranch[] {
          return (children.get(parent) ?? []).flatMap((record) => {
            const nameMatch =
              !term || record.name.toLowerCase().includes(term) || record.path.toLowerCase().includes(term);
            const conversations = sessionHierarchy(
              grouped.get(record.id) ?? [],
              nameMatch ? '' : term,
              matches,
            );
            const subfolders = branches(record.id);
            if (!nameMatch && !conversations.visible.length && !subfolders.length) return [];
            visible.push(...conversations.visible);
            return [{ record, conversations, children: subfolders }];
          });
        }
        const tree = branches();
        const unbound = sessionHierarchy(grouped.get(null) ?? [], term, matches);
        visible.push(...unbound.visible);
        const directWorkspaces = new Set(workspaces.map(({ id }) => id));
        const selected = new Set(
          sessions
            .filter(
              ({ id, workspaceId }) =>
                selection?.has(id) && (workspaceId === null || directWorkspaces.has(workspaceId)),
            )
            .map(({ id }) => id),
        );

        function updateSearch(text: string) {
          setQuery(text);
          searchQuery(text);
        }

        function toggleSearch() {
          if (searching) {
            updateSearch('');
            searchToggle.current?.focus();
          }
          setSearching(!searching);
        }

        const sessionOptions: SessionTreeOptions = {
          active: selectedLocation.sessionId,
          receipts,
          expanded,
          selected,
          selecting: Boolean(selection),
          query: term,
          matches,
          toggle(id) {
            const next = new Set(expanded);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            setExpanded(next);
          },
          select(id, checked) {
            const next = new Set(selected);
            if (checked) next.add(id);
            else next.delete(id);
            setSelection(next);
          },
          activate,
          rename,
          remove: (item) => {
            if (!signal.aborted) void remove(item).catch(report);
          },
          t,
        };

        function reorder({ id: sourceId, target: id, side }: Drag) {
          if (!id || !side || parents.get(sourceId) !== parents.get(id) || signal.aborted) return;
          const siblings = (children.get(parents.get(sourceId)) ?? []).map(({ id }) => id);
          const moved = siblings.filter((id) => id !== sourceId);
          moved.splice(moved.indexOf(id) + Number(side === 'after'), 0, sourceId);
          if (moved.every((id, index) => id === siblings[index])) return;
          const siblingSet = new Set(siblings);
          let next = 0;
          const order = workspaces.map(({ id }) => {
            if (!siblingSet.has(id)) return id;
            const replacement = moved[next++];
            if (replacement === undefined) throw new Error('Invalid workspace permutation');
            return replacement;
          });
          void reorderWorkspaces(order).catch(report);
        }
        function workspaceList(branches: WorkspaceBranch[]) {
          return branches.map(({ record, conversations, children }) => {
            const { id, name, path } = record;
            const current = selectedLocation.workspaceId === id;
            const open = !collapsed.has(id) || Boolean(term);
            return (
              <li key={id}>
                <div
                  className={'workspace-row ui-list-row' + (drag?.id === id ? ' workspace-dragging' : '')}
                  data-workspace-id={id}
                  data-drop-side={drag?.target === id ? drag.side : undefined}
                  draggable={!selection && !term}
                  onDragStart={(event) => {
                    if (
                      event.target instanceof Element &&
                      event.target.closest('.workspace-actions, .tree-button')
                    ) {
                      event.preventDefault();
                      return;
                    }
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', id);
                    setDrag({ id });
                  }}
                  onDragOver={(event) => {
                    if (!drag || drag.id === id || parents.get(drag.id) !== parents.get(id)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    const bounds = event.currentTarget.getBoundingClientRect();
                    const side = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
                    if (drag.target !== id || drag.side !== side) setDrag({ id: drag.id, target: id, side });
                  }}
                  onDragLeave={(event) => {
                    if (
                      drag &&
                      (!(event.relatedTarget instanceof Node) ||
                        !event.currentTarget.contains(event.relatedTarget))
                    )
                      setDrag({ id: drag.id });
                  }}
                  onDrop={(event) => {
                    if (drag?.target !== id) return;
                    event.preventDefault();
                    setDrag(undefined);
                    reorder(drag);
                  }}
                  onDragEnd={() => setDrag(undefined)}
                >
                  <IconButton
                    id={'workspace-toggle-' + id}
                    name="triangle"
                    className="tree-button"
                    label={t(open ? 'collapseWorkspace' : 'expandWorkspace', { name })}
                    aria-expanded={open}
                    onClick={() => {
                      const next = new Set(collapsed);
                      if (open) next.add(id);
                      else next.delete(id);
                      setCollapsed(next);
                    }}
                  />
                  <Button
                    id={'workspace-name-' + id}
                    variant="quiet"
                    className="workspace-name"
                    title={path}
                    aria-current={current ? 'location' : undefined}
                    onClick={() => {
                      if (signal.aborted) return;
                      revealWorkspace(id);
                      selectWorkspace(id);
                    }}
                  >
                    <Icon name={open ? 'folder-open' : 'folder'} />
                    <span>{name}</span>
                    {(labels.get(name) ?? 0) > 1 && (
                      <small>{path.split(/[/\\]/).filter(Boolean).slice(-3).join('/')}</small>
                    )}
                  </Button>
                  <WorkspaceActions
                    record={record}
                    renameWorkspace={renameWorkspace}
                    removeWorkspace={removeWorkspace}
                    t={t}
                    signal={signal}
                    report={report}
                    create={() => {
                      if (signal.aborted) return;
                      revealWorkspace(id);
                      selectWorkspace(id, true);
                    }}
                  />
                </div>
                {open && (
                  <>
                    <SessionTree children={conversations.children} options={sessionOptions} />
                    <ul className="workspace-branch">{workspaceList(children)}</ul>
                  </>
                )}
              </li>
            );
          });
        }

        return (
          <div className="session-navigation">
            <div className="sidebar-caption">
              <span>{t('workspaces')}</span>
              <div id="workspaceActions">
                <IconButton
                  ref={searchToggle}
                  id="searchToggle"
                  name="search"
                  label={t('searchConversations')}
                  aria-controls="sessionSearch"
                  aria-expanded={searching}
                  onClick={toggleSearch}
                />
                <IconButton
                  id="selectMode"
                  name="list-checks"
                  label={t('selectConversations')}
                  aria-pressed={Boolean(selection)}
                  onClick={() => setSelection(selection ? undefined : new Set())}
                />
                <IconButton
                  name="plus"
                  label={t('addWorkspace')}
                  onClick={() => {
                    if (signal.aborted) return;
                    addWorkspace((record) => {
                      if (!signal.aborted) {
                        revealWorkspace(record.id);
                        selectWorkspace(record.id);
                      }
                    });
                  }}
                />
              </div>
            </div>
            <input
              ref={search}
              id="sessionSearch"
              className="ui-input"
              type="search"
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchConversations')}
              hidden={!searching}
              value={query}
              onChange={({ currentTarget }) => updateSearch(currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  toggleSearch();
                }
              }}
            />
            <nav className="sessions" id="sessions" aria-label={t('conversationTree')}>
              <ul className="workspace-branch">
                {workspaceList(tree)}
                {unbound.visible.length > 0 && (
                  <li>
                    <span className="workspace-name">{t('withoutWorkspace')}</span>
                    <SessionTree children={unbound.children} options={sessionOptions} />
                  </li>
                )}
              </ul>
              {!tree.length && !unbound.visible.length && (
                <p className="hint workspace-empty">{term ? t('noMatches') : t('addWorkspaceHint')}</p>
              )}
            </nav>
            <div id="bulkActions" className="bulk-actions" hidden={!selection}>
              <span id="selectedCount" aria-live="polite">
                {t('selectedCount', { count: selected.size })}
              </span>
              <Button
                disabled={!visible.length}
                onClick={() => setSelection(new Set([...selected, ...visible.map(({ id }) => id)]))}
              >
                {t('selectAll')}
              </Button>
              <Button
                disabled={!selected.size}
                onClick={() => void exportSelection([...selected]).catch(report)}
              >
                {t('export')}
              </Button>
              <Button
                variant="danger"
                disabled={!selected.size}
                onClick={() => {
                  if (signal.aborted) return;
                  const ids = [...selected];
                  void removeSelection(ids)
                    .then((removed) => {
                      if (removed && !signal.aborted) setSelection(undefined);
                    })
                    .catch(report);
                }}
              >
                {t('delete')}
              </Button>
              <Button variant="quiet" onClick={() => setSelection(undefined)}>
                {t('cancel')}
              </Button>
            </div>
          </div>
        );
      },
      'conversation',
    ),
    { key: 'conversation-navigation' },
  );
}

export async function exportSessions(sessions: ClientSessions, ids: string[], signal: AbortSignal) {
  const url = URL.createObjectURL(await sessions.export(ids, signal));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'mini-harness-sessions.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
