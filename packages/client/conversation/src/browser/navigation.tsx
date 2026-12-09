import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SessionSearchResult } from '@mini-harness/sessions/identity';
import type { Context } from 'mini-harness/cordis';
import type { SessionSummary } from '@mini-harness/conversation-controller/types';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { SessionsData } from './session-data/api.ts';
import { Button, Icon, IconButton, usePopover, type FloatingOptions } from '@mini-harness/ui-components';
import { workspaceDialogs } from './workspace/dialogs.tsx';
import { sessionHierarchy, workspaceTree } from './navigation-tree.ts';
import { SessionTree, type SessionTreeOptions } from './sessions.tsx';

const collapseKey = 'mini-harness-collapsed-workspaces';
const menuPlacement: FloatingOptions = {};

function WorkspaceActions({
  record,
  workspace,
  signal,
  report,
  create,
}: {
  record: WorkspaceRecord;
  workspace: ReturnType<typeof workspaceDialogs>;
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
        label={'Actions for ' + record.name}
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
        label={'New in ' + record.name}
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
        aria-label="Workspace actions"
      >
        <Button
          ref={rename}
          variant="quiet"
          role="menuitem"
          onClick={() => {
            anchor.hide();
            if (!signal.aborted) workspace.rename(record);
          }}
        >
          <Icon name="edit" />
          Rename
        </Button>
        <Button
          variant="quiet"
          role="menuitem"
          data-danger="true"
          onClick={() => {
            anchor.hide();
            if (!signal.aborted) void workspace.remove(record).catch(report);
          }}
        >
          <Icon name="trash" />
          Delete workspace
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
  const workspace = workspaceDialogs(ctx, sessionStore.get);
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const subscribeSessions = (notify: () => void) => sessionStore.subscribe(notify, ctx.fiber.signal);
  const subscribeSelection = (notify: () => void) => ctx.on('selection/changed', notify);
  const readVisit = () => state.signal;

  function selectWorkspace(id: string, draft = false) {
    state.selectWorkspace(id);
    if (draft) state.clearConversation();
    pages.open();
    layout.closeDrawer();
    if (draft) ctx.emit('composer/focus');
  }

  const rename = miniDialogs.create<SessionSummary>(
    'Rename conversation',
    function Rename({ data, close, signal }) {
      const [title, setTitle] = useState(data.title);
      const [status, setStatus] = useState('');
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
              await sessionStore.rename(data.id, title);
              if (!signal.aborted) close();
            } catch (error) {
              if (!signal.aborted) setStatus(error instanceof Error ? error.message : String(error));
            } finally {
              if (!signal.aborted) setSaving(false);
            }
          }}
        >
          <label className="ui-field">
            <span>Title</span>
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
            {status}
          </p>
          <Button type="submit" variant="primary" disabled={saving}>
            Rename
          </Button>
        </form>
      );
    },
  );

  ctx.miniSlots.register(
    'sidebar.navigation',
    function Navigation({ signal }) {
      const sessions = useSyncExternalStore(subscribeSessions, sessionStore.get);
      const workspaces = useSyncExternalStore(workspaceStore.subscribe, workspaceStore.get);
      const visit = useSyncExternalStore(subscribeSelection, readVisit);
      const { children, grouped, labels, parents } = workspaceTree(workspaces, sessions);
      const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
      const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
        () => new Set(JSON.parse(localStorage.getItem(collapseKey) ?? '[]')),
      );
      const [selection, setSelection] = useState<ReadonlySet<string>>();
      const [searching, setSearching] = useState(false);
      const [query, setQuery] = useState('');
      const [matches, setMatches] = useState<ReadonlyMap<string, SessionSearchResult>>(new Map());
      const [drag, setDrag] = useState<Drag>();
      const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
      const searchRequest = useRef<AbortController>(null);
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
        const item = sessionStore.find(state.activeConversation);
        if (!item) return;
        if (visit !== initialVisit.current && item.workspaceId) revealWorkspace(item.workspaceId);
        setExpanded((prior) => {
          const next = new Set(prior);
          for (let parent = item.ownerId; parent; parent = sessionStore.find(parent)?.ownerId ?? null)
            next.add(parent);
          return next.size === prior.size ? prior : next;
        });
      }, [visit]);
      useLayoutEffect(() => {
        if (searching) search.current?.focus();
      }, [searching]);
      useEffect(
        () => () => {
          clearTimeout(timer.current);
          searchRequest.current?.abort();
        },
        [],
      );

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
        setMatches(new Map());
        clearTimeout(timer.current);
        searchRequest.current?.abort();
        if (text.trim().length < 2) return;
        const request = new AbortController();
        searchRequest.current = request;
        const lifetime = AbortSignal.any([request.signal, signal]);
        timer.current = setTimeout(() => {
          void sessionStore
            .search(text.trim(), lifetime)
            .then((hits) => {
              if (!lifetime.aborted) setMatches(new Map(hits.map((hit) => [hit.id, hit])));
            })
            .catch((error) => {
              if (!lifetime.aborted) report(error);
            });
        }, 250);
      }

      function toggleSearch() {
        if (searching) {
          updateSearch('');
          searchToggle.current?.focus();
        }
        setSearching(!searching);
      }

      const sessionOptions: SessionTreeOptions = {
        active: state.activeConversation,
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
        activate(id) {
          if (signal.aborted) return;
          state.selectConversation(id);
          pages.open();
          layout.closeDrawer();
        },
        rename: rename.open,
        remove(item) {
          if (signal.aborted) return;
          void miniDialogs
            .confirm('Permanently delete "' + item.title + '" and all child conversations?', {
              title: 'Delete conversation',
              signal,
            })
            .then((confirmed) => (confirmed ? state.removeConversations([item.id]) : undefined))
            .catch(report);
        },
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
        void workspaceStore.reorder(order).catch(report);
      }
      function workspaceList(branches: WorkspaceBranch[]) {
        return branches.map(({ record, conversations, children }) => {
          const { id, name, path } = record;
          const current = state.selectedWorkspace === id;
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
                  label={(open ? 'Collapse workspace ' : 'Expand workspace ') + name}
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
                  workspace={workspace}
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
            <span>Workspaces</span>
            <div id="workspaceActions">
              <IconButton
                ref={searchToggle}
                id="searchToggle"
                name="search"
                label="Search workspaces and conversations"
                aria-controls="sessionSearch"
                aria-expanded={searching}
                onClick={toggleSearch}
              />
              <IconButton
                id="selectMode"
                name="list-checks"
                label="Select conversations"
                aria-pressed={Boolean(selection)}
                onClick={() => setSelection(selection ? undefined : new Set())}
              />
              <IconButton
                name="plus"
                label="Add workspace"
                onClick={() => {
                  if (signal.aborted) return;
                  workspace.open(
                    workspaces.find(({ id }) => id === state.selectedWorkspace),
                    (record) => {
                      if (signal.aborted) return;
                      revealWorkspace(record.id, workspaceTree(workspaceStore.get()).parents);
                      selectWorkspace(record.id);
                    },
                  );
                }}
              />
            </div>
          </div>
          <input
            ref={search}
            id="sessionSearch"
            className="ui-input"
            type="search"
            placeholder="Search workspaces and chats"
            aria-label="Search workspaces and conversations"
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
          <nav className="sessions" id="sessions" aria-label="Conversation tree">
            <ul className="workspace-branch">
              {workspaceList(tree)}
              {unbound.visible.length > 0 && (
                <li>
                  <span className="workspace-name">Without workspace</span>
                  <SessionTree children={unbound.children} options={sessionOptions} />
                </li>
              )}
            </ul>
            {!tree.length && !unbound.visible.length && (
              <p className="hint workspace-empty">
                {term ? 'No matches' : 'Add a workspace to start a conversation.'}
              </p>
            )}
          </nav>
          <div id="bulkActions" className="bulk-actions" hidden={!selection}>
            <span id="selectedCount" aria-live="polite">
              {selected.size} selected
            </span>
            <Button
              disabled={!visible.length}
              onClick={() => setSelection(new Set([...selected, ...visible.map(({ id }) => id)]))}
            >
              Select all
            </Button>
            <Button
              disabled={!selected.size}
              onClick={() => void exportSessions(sessionStore, [...selected], signal).catch(report)}
            >
              Export
            </Button>
            <Button
              variant="danger"
              disabled={!selected.size}
              onClick={() => {
                if (signal.aborted) return;
                const ids = [...selected];
                void miniDialogs
                  .confirm(
                    'Permanently delete ' + ids.length + ' selected conversations and their descendants?',
                    { title: 'Delete conversations', signal },
                  )
                  .then(async (confirmed) => {
                    if (!confirmed) return;
                    await state.removeConversations(ids);
                    if (!signal.aborted) setSelection(undefined);
                  })
                  .catch(report);
              }}
            >
              Delete
            </Button>
            <Button variant="quiet" onClick={() => setSelection(undefined)}>
              Cancel
            </Button>
          </div>
        </div>
      );
    },
    { key: 'conversation-navigation' },
  );
}

export async function exportSessions(sessions: SessionsData, ids: string[], signal: AbortSignal) {
  const url = URL.createObjectURL(await sessions.export(ids, signal));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'mini-harness-sessions.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
