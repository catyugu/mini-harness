import css from './style.module.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SessionSearchResult } from '@mini-harness/sessions/identity';
import type { PropsLocale, TranslateNS } from '@mini-harness/ui-slots/browser/api';
import type { Context } from '@catyugu/mini-harness/cordis';
import type { SessionSummary } from '@mini-harness/conversation/stream';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { ClientSessions } from './session-data/api.ts';
import { Button, Icon, FileTypeIcon, Menu, Input, Modal } from '@mini-harness/ui-primitives';
import { WorkspacePicker, RenameWorkspace } from './workspace/dialogs.tsx';
import { sessionHierarchy, workspaceTree } from './navigation-tree.ts';
import { SessionTree, type SessionTreeOptions } from './sessions.tsx';

const collapseKey = 'mini-harness-collapsed-workspaces';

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
  const [open, setOpen] = useState(false);
  return (
    <div className={css['workspace-actions']!}>
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        autoFocus
        label={t('workspaceActions')}
        listClassName={css['workspace-menu']!}
        anchor={
          <Button
            size="sm"
            id={'workspace-more-' + record.id}
            className={css['workspace-more']!}
            label={t('actionsFor', { name: record.name })}
            icon="ellipsis"
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                setOpen(true);
              }
            }}
          />
        }
        items={[
          {
            id: 'rename',
            label: (
              <>
                <Icon name="edit" />
                {t('rename')}
              </>
            ),
          },
          {
            id: 'delete',
            label: (
              <>
                <Icon name="trash" />
                {t('deleteWorkspace')}
              </>
            ),
            danger: true,
          },
        ]}
        onSelect={(action) => {
          if (signal.aborted) return;
          if (action === 'rename') renameWorkspace(record);
          else void removeWorkspace(record).catch(report);
        }}
      />
      <Button
        size="sm"
        id={'workspace-new-' + record.id}
        label={t('newIn', { name: record.name })}
        icon="new-chat"
        onClick={() => {
          setOpen(false);
          create();
        }}
      />
    </div>
  );
}

interface WorkspaceBranch {
  record: WorkspaceRecord;
  conversations: ReturnType<typeof sessionHierarchy>;
  children: WorkspaceBranch[];
}

type Drag = { id: string; target?: string; side?: 'before' | 'after' };

function RenameSession({
  record,
  save,
  close,
  t,
  formatError,
}: Pick<PropsLocale<'conversation'>, 't' | 'formatError'> & {
  record: SessionSummary;
  save(id: string, title: string): Promise<void>;
  close(): void;
}) {
  const [title, setTitle] = useState(record.title);
  const [status, setStatus] = useState<unknown>();
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const lifetime = useRef<AbortController>(undefined);
  useEffect(() => {
    const current = new AbortController();
    lifetime.current = current;
    input.current?.select();
    return () => current.abort();
  }, []);
  return (
    <Modal open title={t('renameConversation')} closeLabel={t('close')} onClose={close}>
      <form
        className={css['workspace-form']!}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
        }}
        onSubmit={async (event) => {
          event.preventDefault();
          const signal = lifetime.current!.signal;
          if (signal.aborted || saving) return;
          setSaving(true);
          try {
            await save(record.id, title);
            if (!signal.aborted) close();
          } catch (error) {
            if (!signal.aborted) setStatus(error);
          } finally {
            if (!signal.aborted) setSaving(false);
          }
        }}
      >
        <label>
          <span>{t('title')}</span>
          <Input
            ref={input}
            name="title"
            required
            maxLength={140}
            value={title}
            onChange={({ currentTarget }) => setTitle(currentTarget.value)}
          />
        </label>
        <p role="status">{status === undefined ? '' : formatError(status)}</p>
        <Button type="submit" variant="primary" disabled={saving}>
          {t('rename')}
        </Button>
      </form>
    </Modal>
  );
}

export function sessionNavigation(ctx: Context) {
  const {
    miniSelection: state,
    miniSessions: sessionStore,
    miniWorkspaces: workspaceStore,
    miniDialogs,
    miniLayout: layout,
    miniPages: pages,
  } = ctx;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const t = ctx.locale.bind('conversation');
  function selectWorkspace(id: string, draft = false) {
    state.selectWorkspace(id);
    if (draft) state.clearConversation();
    pages.open();
    layout.closeDrawer();
    if (draft) ctx.emit('composer/focus');
  }

  const signal = ctx.fiber.signal;
  ctx.miniSlots.inject('sidebar.navigation', () =>
    ctx.miniSlots.register(
      {
        name: 'sidebar.navigation',
        id: 'conversation-navigation',
        locale: 'conversation',
        inject: () => ({
          hooks: {
            sessions: sessionStore,
            receipts: sessionStore.receipts,
            workspaces: workspaceStore,
            selection: state,
          },
          searchSessions: (text: string, signal: AbortSignal) => sessionStore.search(text, signal),
          selectWorkspace,
          report,
          browseWorkspace: (path: string, signal: AbortSignal) => workspaceStore.browse(path, signal),
          createWorkspace: (path: string) => workspaceStore.create(path),
          saveWorkspace: (id: string, name: string) => workspaceStore.rename(id, name),
          saveSession: (id: string, title: string) => sessionStore.rename(id, title),
          async removeWorkspace(record: WorkspaceRecord) {
            const count = sessionStore
              .getSnapshot()
              .filter((session) => session.workspaceId === record.id).length;
            if (
              await miniDialogs.confirm(t('deleteWorkspaceConfirm', { name: record.name, count }), {
                title: t('deleteWorkspace'),
                signal,
              })
            )
              await workspaceStore.remove(record.id);
          },
          activate(id: string) {
            state.selectConversation(id);
            pages.open();
            layout.closeDrawer();
          },
          async remove(item: SessionSummary) {
            if (
              await miniDialogs.confirm(t('deleteConversationConfirm', { name: item.title }), {
                title: t('deleteConversation'),
                signal,
              })
            )
              await state.removeConversations([item.id]);
          },
          reorder: (order: string[]) => workspaceStore.reorder(order),
          exportSelection: (ids: string[], signal: AbortSignal) => exportSessions(sessionStore, ids, signal),
          async removeSelection(ids: string[]) {
            const confirmed = await miniDialogs.confirm(
              t('deleteConversationsConfirm', { count: ids.length }),
              {
                title: t('deleteConversations'),
                signal,
              },
            );
            if (confirmed) await state.removeConversations(ids);
            return confirmed;
          },
        }),
      },
      function Navigation({
        signal,
        useSessions,
        useReceipts,
        useWorkspaces,
        useSelection,
        searchSessions,
        selectWorkspace,
        report,
        saveWorkspace,
        saveSession,
        browseWorkspace,
        createWorkspace,
        removeWorkspace,
        activate,
        remove,
        reorder: reorderWorkspaces,
        exportSelection,
        removeSelection,
        t,
        formatError,
      }) {
        const sessions = useSessions((value) => value);
        const receipts = useReceipts((value) => value);
        const workspaces = useWorkspaces((value) => value);
        const selectedLocation = useSelection((value) => value);
        const visit = selectedLocation.sessionId;
        const [matches, setMatches] = useState<ReadonlyMap<string, SessionSearchResult>>(new Map());
        const { children, grouped, labels, parents } = workspaceTree(workspaces, sessions);
        const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
        const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
          () => new Set(JSON.parse(localStorage.getItem(collapseKey) ?? '[]')),
        );
        const [selection, setSelection] = useState<ReadonlySet<string>>();
        const [searching, setSearching] = useState(false);
        const [query, setQuery] = useState('');
        const [workspaceToAdd, setWorkspaceToAdd] = useState<string>();
        const [workspaceToRename, setWorkspaceToRename] = useState<WorkspaceRecord>();
        const [sessionToRename, setSessionToRename] = useState<SessionSummary>();
        useEffect(() => {
          setMatches(new Map());
          if (query.trim().length < 2) return;
          const request = new AbortController();
          const lifetime = AbortSignal.any([signal, request.signal]);
          const timer = setTimeout(() => {
            void searchSessions(query.trim(), lifetime).then(
              (hits) => {
                if (!lifetime.aborted) setMatches(new Map(hits.map((hit) => [hit.id, hit])));
              },
              (error) => {
                if (!lifetime.aborted) report(error);
              },
            );
          }, 250);
          return () => {
            clearTimeout(timer);
            request.abort();
          };
        }, [query, signal, searchSessions, report]);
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

        function toggleSearch() {
          if (searching) {
            setQuery('');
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
          rename: setSessionToRename,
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
                  className={
                    css['workspace-row']! + (drag?.id === id ? ` ${css['workspace-dragging']!}` : '')
                  }
                  data-workspace-id={id}
                  data-drop-side={drag?.target === id ? drag.side : undefined}
                  draggable={!selection && !term}
                  onDragStart={(event) => {
                    if (
                      event.target instanceof Element &&
                      event.target.closest(`.${css['workspace-actions']!}, .${css['tree-button']!}`)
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
                  <Button
                    size="sm"
                    id={'workspace-toggle-' + id}
                    icon="triangle"
                    className={css['tree-button']!}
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
                    size="sm"
                    id={'workspace-name-' + id}
                    variant="ghost"
                    className={css['workspace-name']!}
                    title={path}
                    aria-current={current ? 'location' : undefined}
                    onClick={() => {
                      if (signal.aborted) return;
                      revealWorkspace(id);
                      selectWorkspace(id);
                    }}
                  >
                    <FileTypeIcon path={path} kind={open ? 'folder-open' : 'folder'} />
                    <span>{name}</span>
                    {(labels.get(name) ?? 0) > 1 && (
                      <small>{path.split(/[/\\]/).filter(Boolean).slice(-3).join('/')}</small>
                    )}
                  </Button>
                  <WorkspaceActions
                    record={record}
                    renameWorkspace={setWorkspaceToRename}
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
                    <ul>{workspaceList(children)}</ul>
                  </>
                )}
              </li>
            );
          });
        }

        return (
          <div className={css['session-navigation']!}>
            <div className={css['sidebar-caption']!}>
              <span>{t('workspaces')}</span>
              <div id="workspaceActions" className={css.workspaceActions!}>
                <Button
                  size="sm"
                  className={css['workspace-control']!}
                  ref={searchToggle}
                  id="searchToggle"
                  icon="search"
                  label={t('searchConversations')}
                  aria-controls="sessionSearch"
                  aria-expanded={searching}
                  onClick={toggleSearch}
                />
                <Button
                  size="sm"
                  className={css['workspace-control']!}
                  id="selectMode"
                  icon="list-checks"
                  label={t('selectConversations')}
                  aria-pressed={Boolean(selection)}
                  onClick={() => setSelection(selection ? undefined : new Set())}
                />
                <Button
                  size="sm"
                  className={css['workspace-control']!}
                  icon="plus"
                  label={t('addWorkspace')}
                  onClick={() => {
                    if (signal.aborted) return;
                    setWorkspaceToAdd(
                      workspaces.find((record) => record.id === selectedLocation.workspaceId)?.path ?? '',
                    );
                  }}
                />
              </div>
            </div>
            <Input
              ref={search}
              id="sessionSearch"
              className={` ${css.sessionSearch!}`}
              type="search"
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchConversations')}
              hidden={!searching}
              value={query}
              onChange={({ currentTarget }) => setQuery(currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  toggleSearch();
                }
              }}
            />
            <nav className={css.sessions!} id="sessions" aria-label={t('conversationTree')}>
              <ul>
                {workspaceList(tree)}
                {unbound.visible.length > 0 && (
                  <li>
                    <span className={css['workspace-name']!}>{t('withoutWorkspace')}</span>
                    <SessionTree children={unbound.children} options={sessionOptions} />
                  </li>
                )}
              </ul>
              {!tree.length && !unbound.visible.length && (
                <p className={css['workspace-empty']!}>{term ? t('noMatches') : t('addWorkspaceHint')}</p>
              )}
            </nav>
            {workspaceToAdd !== undefined && (
              <WorkspacePicker
                path={workspaceToAdd}
                create={createWorkspace}
                browse={browseWorkspace}
                t={t}
                formatError={formatError}
                close={() => setWorkspaceToAdd(undefined)}
                onAdd={(record) => {
                  revealWorkspace(record.id);
                  selectWorkspace(record.id);
                }}
              />
            )}
            {workspaceToRename && (
              <RenameWorkspace
                key={workspaceToRename.id}
                record={workspaceToRename}
                save={saveWorkspace}
                close={() => setWorkspaceToRename(undefined)}
                t={t}
                formatError={formatError}
              />
            )}
            {sessionToRename && (
              <RenameSession
                key={sessionToRename.id}
                record={sessionToRename}
                save={saveSession}
                close={() => setSessionToRename(undefined)}
                t={t}
                formatError={formatError}
              />
            )}
            <div id="bulkActions" className={css['bulk-actions']!} hidden={!selection}>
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
                onClick={() => void exportSelection([...selected], signal).catch(report)}
              >
                {t('export')}
              </Button>
              <Button
                data-danger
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
              <Button variant="ghost" onClick={() => setSelection(undefined)}>
                {t('cancel')}
              </Button>
            </div>
          </div>
        );
      },
    ),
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
