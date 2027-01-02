import css from './style.module.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SessionSearchResult } from '@mini-harness/session-data';
import type { TranslateNS } from '@mini-harness/ui-slots';
import type { Context } from '@mini-harness/cordis';
import type { SessionSummary } from '@mini-harness/conversation-stream';
import type { WorkspaceRecord } from '@mini-harness/workspaces';
import type { ClientSessions } from '@mini-harness/client-sessions/client';
import { Button, Icon, FileTypeIcon, Menu, Input } from '@mini-harness/ui-primitives';
import { WorkspacePicker, RenameDialog } from './workspace/dialogs.tsx';
import { pruneNavigation, sessionHierarchy, useNavigationList } from './navigation-tree.ts';
import { SessionTree, useReorder, type SessionTreeOptions } from './sessions.tsx';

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
  function openNavigation() {
    pages.open();
    layout.closeDrawer();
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
          findSession: (id: string | undefined) => sessionStore.find(id),
          searchSessions: (text: string, signal: AbortSignal) => sessionStore.search(text, signal),
          selectWorkspace(id: string) {
            state.selectWorkspace(id);
            openNavigation();
          },
          newConversation(id: string) {
            state.newConversation(id);
            openNavigation();
            ctx.emit('composer/focus');
          },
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
            openNavigation();
          },
          reorder: (order: string[]) => workspaceStore.reorder(order),
          exportSelection: (ids: string[], signal: AbortSignal) => exportSessions(sessionStore, ids, signal),
          async removeSelection(ids: string[], name?: string) {
            const selection = new Set(ids);
            const cascaded = sessionStore.getSnapshot().filter((row) => {
              if (selection.has(row.id)) return false;
              for (let p = row.ownerId; p; p = sessionStore.find(p)?.ownerId ?? null)
                if (selection.has(p)) return true;
              return false;
            }).length;
            const confirmed = await miniDialogs.confirm(
              t('deleteConversationsConfirm', {
                count: ids.length,
                cascaded,
                name: name ? ' (' + name + ')' : '',
              }),
              {
                title: t(name ? 'deleteConversation' : 'deleteConversations'),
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
        findSession,
        searchSessions,
        selectWorkspace,
        newConversation,
        report,
        saveWorkspace,
        saveSession,
        browseWorkspace,
        createWorkspace,
        removeWorkspace,
        activate,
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
        const labels = useMemo(() => {
          const counts = new Map<string, number>();
          for (const { name } of workspaces) counts.set(name, (counts.get(name) ?? 0) + 1);
          return counts;
        }, [workspaces]);
        const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
        const [collapsedIds, setCollapsed] = useNavigationList('collapsed-workspaces');
        const collapsed = useMemo(() => new Set(collapsedIds), [collapsedIds]);
        const [selection, setSelection] = useState<ReadonlySet<string>>();
        const [searching, setSearching] = useState(false);
        const [query, setQuery] = useState('');
        const [workspaceToAdd, setWorkspaceToAdd] = useState<string>();
        const [renaming, rename] = useState<WorkspaceRecord | SessionSummary>();
        useEffect(() => {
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

        const search = useRef<HTMLInputElement>(null);
        const searchToggle = useRef<HTMLButtonElement>(null);
        const initialVisit = useRef(visit);

        function revealWorkspace(id: string) {
          if (collapsed.has(id)) setCollapsed(collapsedIds.filter((item) => item !== id));
        }
        useLayoutEffect(() => {
          const item = findSession(visit);
          if (!item) return;
          if (visit !== initialVisit.current && item.workspaceId) revealWorkspace(item.workspaceId);
          setExpanded((prior) => {
            const next = new Set(prior);
            for (let parent = item.ownerId; parent; parent = findSession(parent)?.ownerId ?? null)
              next.add(parent);
            return next.size === prior.size ? prior : next;
          });
        }, [visit]);
        useLayoutEffect(() => {
          if (searching) search.current?.focus();
        }, [searching]);
        const term = query.trim().toLowerCase();
        useEffect(() => pruneNavigation(workspaces, sessions), [workspaces, sessions]);
        const { grouped, eligible } = useMemo(
          () => sessionHierarchy(workspaces, sessions, findSession, term, matches),
          [workspaces, sessions, findSession, term, matches],
        );
        const unbound = grouped.get(null)!.children;
        const selected = new Set([...eligible].filter((id) => selection?.has(id)));
        useEffect(() => {
          if (selection && selection.size !== selected.size) setSelection(selected);
        }, [selection, eligible]);

        function searchFor(text: string) {
          setQuery(text);
          setMatches(new Map());
          if (selection) setSelection(new Set());
        }

        function toggleSearch() {
          if (searching) {
            searchFor('');
            searchToggle.current?.focus();
          }
          setSearching(!searching);
        }

        const sessionOptions: SessionTreeOptions = {
          active: selectedLocation.sessionId,
          receipts,
          expanded,
          selected: selection && selected,
          eligible,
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
            if (!signal.aborted) void removeSelection([item.id], item.title).catch(report);
          },
          t,
        };

        const workspaceDrag = useReorder(workspaces, !selection && !term, (ids) => {
          if (!signal.aborted) void reorderWorkspaces(ids).catch(report);
        });
        const workspaceRows = workspaces.map((record) => {
          const { showAll, children } = grouped.get(record.id)!;
          if (!showAll && !children.size) return null;
          const { id, name, path } = record;
          const current = selectedLocation.workspaceId === id;
          const open = !collapsed.has(id) || Boolean(term);
          return (
            <li key={id}>
              <div className={css['workspace-row']!} data-workspace-id={id} {...workspaceDrag(id)}>
                <Button
                  size="sm"
                  id={'workspace-toggle-' + id}
                  icon="triangle"
                  className={css['tree-button']!}
                  label={t(open ? 'collapseWorkspace' : 'expandWorkspace', { name })}
                  aria-expanded={open}
                  onClick={() => (collapsed.has(id) ? revealWorkspace(id) : setCollapsed([...collapsed, id]))}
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
                  renameWorkspace={rename}
                  removeWorkspace={removeWorkspace}
                  t={t}
                  signal={signal}
                  report={report}
                  create={() => {
                    if (signal.aborted) return;
                    revealWorkspace(id);
                    newConversation(id);
                  }}
                />
              </div>
              {open && children.size > 0 && <SessionTree children={children} options={sessionOptions} />}
            </li>
          );
        });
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
              onChange={({ currentTarget }) => searchFor(currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  toggleSearch();
                }
              }}
            />
            <nav className={css.sessions!} id="sessions" aria-label={t('conversationTree')}>
              <ul>
                {workspaceRows}
                {unbound.size > 0 && (
                  <li>
                    <span className={css['workspace-name']!}>{t('withoutWorkspace')}</span>
                    <SessionTree children={unbound} options={sessionOptions} />
                  </li>
                )}
              </ul>
              {!unbound.size && workspaceRows.every((row) => !row) && (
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
            {renaming && (
              <RenameDialog
                key={renaming.id}
                initial={'name' in renaming ? renaming.name : renaming.title}
                title={t('name' in renaming ? 'renameWorkspace' : 'renameConversation')}
                label={t('name' in renaming ? 'workspaceName' : 'title')}
                save={(value) => ('name' in renaming ? saveWorkspace : saveSession)(renaming.id, value)}
                t={t}
                formatError={formatError}
                close={() => rename(undefined)}
              />
            )}
            <div id="bulkActions" className={css['bulk-actions']!} hidden={!selection}>
              <span id="selectedCount" aria-live="polite">
                {t('selectedCount', { count: selected.size })}
              </span>
              <Button disabled={!selection || !eligible.size} onClick={() => setSelection(eligible)}>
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
