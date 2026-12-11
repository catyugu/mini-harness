import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SessionSearchResult } from '@mini-harness/sessions/identity';
import type { SlotProps, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { DialogViewProps } from '@mini-harness/ui-layout/browser/api';
import type { Context } from 'mini-harness/cordis';
import type { SessionSummary } from '@mini-harness/conversation/stream';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { ClientSessions } from './session-data/api.ts';
import type { ConversationFeedbackTarget } from './feedback.ts';
import {
  Button,
  Icon,
  IconButton,
  FileTypeIcon,
  Field,
  usePopover,
  type FloatingOptions,
} from '@mini-harness/ui-components';
import { en, zh } from './locale.ts';
import { workspaceDialogs } from './workspace/dialogs.tsx';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type {} from './navigation-api.ts';
import { sessionHierarchy, workspaceTree } from './navigation-tree.ts';
import { SessionTree, type SessionTreeOptions } from './sessions.tsx';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';

const collapseKey = 'mini-harness-collapsed-workspaces';
const menuPlacement: FloatingOptions = {};

function WorkspaceActions({
  record,
  renameWorkspace,
  removeWorkspace,
  t,
  signal,
  create,
}: {
  record: WorkspaceRecord;
  renameWorkspace(record: WorkspaceRecord): void;
  removeWorkspace(record: WorkspaceRecord): Promise<void>;
  t: TranslateNS<'conversation'>;
  signal: AbortSignal;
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
            if (!signal.aborted) void removeWorkspace(record);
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
  function captureFeedback() {
    const { sessionId, workspaceId } = state.getSnapshot();
    const target: ConversationFeedbackTarget = {
      scope: sessionId ? { kind: 'session', sessionId } : { kind: 'root' },
      workspaceId,
    };
    return (error: unknown) => ctx.emit('conversation/feedback', error, target);
  }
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
      (owner: Observable<DialogViewProps<SessionSummary>>) => ({
        save: (title: string) => sessionStore.rename(owner.getSnapshot().data.id, title),
      }),
      'conversation',
    )(function Rename({ data, close, signal, save, t, formatError }) {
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
          <Field label={t('title')}>
            <input
              ref={input}
              name="title"
              required
              maxLength={140}
              value={title}
              onChange={({ currentTarget }) => setTitle(currentTarget.value)}
            />
          </Field>
          <p className="form-error" role="status">
            {status === undefined ? '' : formatError(status)}
          </p>
          <Button type="submit" variant="primary" disabled={saving}>
            {t('rename')}
          </Button>
        </form>
      );
    }),
  );

  function createSearch(signal: AbortSignal) {
    let value: ReadonlyMap<string, SessionSearchResult> = new Map();
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const { notify, subscribe } = createNotifier(signal, (error) => ctx.logger.error(error));
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        request?.abort();
      },
      { once: true },
    );
    return {
      getSnapshot: () => value,
      subscribe,
      search(text: string) {
        clearTimeout(timer);
        request?.abort();
        value = new Map();
        notify();
        if (signal.aborted || text.trim().length < 2) return;
        request = new AbortController();
        const lifetime = AbortSignal.any([signal, request.signal]);
        const report = captureFeedback();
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
    'sidebar.workspaces',
    ctx.miniSlots.bind((_owner: Observable<SlotProps<'sidebar.workspaces'>>, viewSignal) => {
      const search = createSearch(viewSignal);
      function action<A extends unknown[], R>(
        run: (...args: A) => Promise<R>,
        operation?: 'export' | 'delete',
      ) {
        return async (...args: A) => {
          const report = captureFeedback();
          try {
            return await run(...args);
          } catch (error) {
            if (!viewSignal.aborted) {
              if (operation)
                ctx.emit('workspace/notice', {
                  kind: 'failed',
                  operation,
                  message: ctx.locale.formatError(error),
                });
              else report(error);
            }
          }
        };
      }
      return {
        hooks: {
          sessions: sessionStore,
          receipts: sessionStore.receipts,
          workspaces: workspaceStore,
          selection: state,
          matches: search,
          flow: ctx.miniSlots.outlet('sidebar.workspaces.directoryFlow'),
          rowMenu: ctx.miniSlots.outlet('sidebar.workspaces.session.menu.item'),
          rowHover: ctx.miniSlots.outlet('sidebar.session.row.hover'),
        },
        search: search.search,
        async createWorkspace(path: string) {
          const workspace = await workspaceStore.create(path);
          if (!viewSignal.aborted) ctx.emit('workspace/notice', { kind: 'created', workspace });
          return workspace;
        },
        selectWorkspace,
        renameWorkspace: workspace.rename,
        removeWorkspace: action(workspace.remove, 'delete'),
        activate(id: string) {
          if (!viewSignal.aborted) {
            state.selectConversation(id);
            pages.open();
            layout.closeDrawer();
          }
        },
        rename: rename.open,
        remove: action(async (item: SessionSummary) => {
          if (
            await miniDialogs.confirm(t('deleteConversationConfirm', { name: item.title }), {
              title: t('deleteConversation'),
              signal: viewSignal,
            })
          ) {
            await state.removeConversations([item.id]);
            if (!viewSignal.aborted) ctx.emit('workspace/notice', { kind: 'deleted', sessionIds: [item.id] });
          }
        }, 'delete'),
        reorder: action((order: string[]) => workspaceStore.reorder(order)),
        exportSelection: action(async (ids: string[]) => {
          await exportSessions(sessionStore, ids, viewSignal);
          if (!viewSignal.aborted) ctx.emit('workspace/notice', { kind: 'exported', sessionIds: ids });
        }, 'export'),
        removeSelection: action(async (ids: string[]) => {
          const confirmed = await miniDialogs.confirm(
            t('deleteConversationsConfirm', { count: ids.length }),
            { title: t('deleteConversations'), signal: viewSignal },
          );
          if (confirmed) {
            await state.removeConversations(ids);
            if (!viewSignal.aborted) ctx.emit('workspace/notice', { kind: 'deleted', sessionIds: ids });
          }
          return confirmed;
        }, 'delete'),
      };
    }, 'conversation')(function Navigation({
      signal,
      useSessions,
      useReceipts,
      useWorkspaces,
      useSelection,
      useMatches,
      useFlow,
      useRowMenu,
      useRowHover,
      createWorkspace,
      search: searchQuery,
      selectWorkspace,
      renameWorkspace,
      removeWorkspace,
      activate,
      rename,
      remove,
      reorder: reorderWorkspaces,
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
      const hasFlow = useFlow((value) => value.length > 0);
      const hasMenu = useRowMenu((value) => value.length > 0);
      const hasHover = useRowHover((value) => value.length > 0);
      const [picking, setPicking] = useState(false);
      const [creatingWorkspace, setCreatingWorkspace] = useState(false);
      const [directoryError, setDirectoryError] = useState('');
      useEffect(() => {
        if (!hasFlow) setPicking(false);
      }, [hasFlow]);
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
        signal,
        hasMenu,
        hasHover,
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
          if (!signal.aborted) void remove(item);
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
        void reorderWorkspaces(order);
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
                  <FileTypeIcon path={path} kind={open ? 'directory-open' : 'directory'} />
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
          {picking && hasFlow && (
            <Slot
              name="sidebar.workspaces.directoryFlow"
              owner={{
                open: picking,
                busy: creatingWorkspace,
                initialPath: workspaces.find((record) => record.id === selectedLocation.workspaceId)?.path,
                onCancel: () => setPicking(false),
                onError: (message) => {
                  setPicking(false);
                  setDirectoryError(message);
                },
                onPicked: async (path) => {
                  if (creatingWorkspace) return;
                  setCreatingWorkspace(true);
                  try {
                    const record = await createWorkspace(path);
                    if (!signal.aborted) {
                      setPicking(false);
                      revealWorkspace(record.id);
                      selectWorkspace(record.id);
                    }
                  } finally {
                    if (!signal.aborted) setCreatingWorkspace(false);
                  }
                },
              }}
            />
          )}
          <p className="form-error" role="status">
            {directoryError}
          </p>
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
                hidden={!hasFlow}
                onClick={() => {
                  setDirectoryError('');
                  setPicking(true);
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
            <Button disabled={!selected.size} onClick={() => void exportSelection([...selected])}>
              {t('export')}
            </Button>
            <Button
              variant="danger"
              disabled={!selected.size}
              onClick={() => {
                if (signal.aborted) return;
                const ids = [...selected];
                void removeSelection(ids).then((removed) => {
                  if (removed && !signal.aborted) setSelection(undefined);
                });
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
    }),
    {
      children: {
        'sidebar.workspaces.directoryFlow': { kind: 'single', scope: 'root' },
        'sidebar.session.row.leading': { kind: 'list', scope: 'root' },
        'sidebar.session.row.trailing': { kind: 'list', scope: 'root' },
        'sidebar.session.row.hover': { kind: 'list', scope: 'root' },
        'sidebar.workspaces.session.menu.item': { kind: 'list', scope: 'root' },
        'sidebar.workspaces.session.row.action': { kind: 'list', scope: 'root' },
      },
    },
  );
  ctx.miniSlots.register(
    'sidebar.workspaces.session.row.action',
    ctx.miniSlots.bind(
      (_owner: Observable<SlotProps<'sidebar.workspaces.session.row.action'>>) => ({}),
      'conversation',
    )(function Rename({ sessionId, title, rename, t }) {
      return (
        <IconButton
          id={'rename-' + sessionId}
          label={t('renameItem', { name: title })}
          name="edit"
          onClick={rename}
        />
      );
    }),
    { id: 'rename', order: 10 },
  );
  ctx.miniSlots.register(
    'sidebar.workspaces.session.row.action',
    ctx.miniSlots.bind(
      (_owner: Observable<SlotProps<'sidebar.workspaces.session.row.action'>>) => ({}),
      'conversation',
    )(function Remove({ sessionId, title, remove, t }) {
      return (
        <IconButton
          id={'delete-' + sessionId}
          label={t('deleteItem', { name: title })}
          name="trash"
          onClick={remove}
        />
      );
    }),
    { id: 'delete', order: 20 },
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
