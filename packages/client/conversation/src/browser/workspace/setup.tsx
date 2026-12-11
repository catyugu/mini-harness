import { useEffect, useRef, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { SlotViewProps, SlotProps, FactoryViewProps } from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import { Button, FileTypeIcon, ModalDialog, Toast, Menu } from '@mini-harness/ui-components';
import { registerDirectoryBrowsers } from './directory.tsx';
import type { WorkspaceNotice, WorkspacePickerProps } from '../navigation-api.ts';

type DirectoryFlow = 'workspace.picker.directoryFlow' | 'conversation.hero.workspace.directoryFlow';
export function registerWorkspaceViews(ctx: Context) {
  const { miniWorkspaces: workspaces, miniSessions: sessions, miniSlots: slots } = ctx;
  registerDirectoryBrowsers(ctx);
  function picker(flowName: DirectoryFlow) {
    return slots.bind(
      (owner: Observable<SlotViewProps<'root'> & WorkspacePickerProps>, signal) => ({
        hooks: { workspaces, flow: slots.outlet(flowName) },
        async select(record: WorkspaceRecord) {
          if (!signal.aborted) await owner.getSnapshot().onPick(record);
        },
        async create(path: string) {
          const record = await workspaces.create(path);
          if (signal.aborted) return;
          ctx.emit('workspace/notice', { kind: 'created', workspace: record });
          await owner.getSnapshot().onPick(record);
        },
      }),
      'conversation',
    )(function WorkspacePicker({
      open,
      anchorRef,
      selectedId,
      onClose,
      useWorkspaces,
      useFlow,
      select,
      create,
      signal,
      t,
      formatError,
    }) {
      const records = useWorkspaces((value) => value);
      const canAdd = useFlow((value) => value.length > 0);
      const [picking, setPicking] = useState(false);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState<unknown>();
      useEffect(() => {
        if (!canAdd) setPicking(false);
      }, [canAdd]);
      function add() {
        onClose();
        setError(undefined);
        setPicking(true);
      }
      useEffect(() => {
        if (open && anchorRef.current && !records.length && canAdd && !picking) add();
      }, [open, records.length, canAdd, picking]);
      return (
        <>
          <Menu
            signal={signal}
            label={t('workspaces')}
            anchorRef={anchorRef}
            open={open}
            onClose={onClose}
            placement={{ width: 300 }}
            className="workspace-menu"
          >
            {() => (
              <>
                {records.map((record) => (
                  <Button
                    key={record.id}
                    variant="quiet"
                    className="ui-list-item"
                    role="menuitemradio"
                    aria-checked={record.id === selectedId}
                    onClick={() => {
                      setError(undefined);
                      void select(record).catch((error: unknown) => {
                        if (!signal.aborted) setError(error);
                      });
                    }}
                  >
                    {record.name}
                  </Button>
                ))}
                {canAdd && (
                  <Button variant="quiet" role="menuitem" onClick={add}>
                    {t('addWorkspace')}
                  </Button>
                )}
                <p role="status" className="form-error">
                  {error === undefined ? '' : formatError(error)}
                </p>
              </>
            )}
          </Menu>
          {canAdd && (
            <Slot
              name={flowName}
              owner={{
                open: picking,
                busy,
                initialPath: records.find((record) => record.id === selectedId)?.path,
                onCancel: () => setPicking(false),
                onError: (message) => {
                  setPicking(false);
                  setError(new Error(message));
                },
                onPicked: async (path) => {
                  if (busy) return;
                  setBusy(true);
                  try {
                    await create(path);
                    if (!signal.aborted) setPicking(false);
                  } finally {
                    if (!signal.aborted) setBusy(false);
                  }
                },
              }}
            />
          )}
          {!open && !picking && error !== undefined && (
            <ModalDialog title={t('addWorkspace')} closeLabel={t('close')} close={() => setError(undefined)}>
              <p role="alert">{formatError(error)}</p>
              {canAdd && <Button onClick={add}>{t('browse')}</Button>}
            </ModalDialog>
          )}
        </>
      );
    });
  }
  slots.registerFactory('workspace.picker', picker('workspace.picker.directoryFlow'), {
    scope: 'root',
    slots: {},
    children: { 'workspace.picker.directoryFlow': { kind: 'single', scope: 'root' } },
  });
  const HeroPicker = picker('conversation.hero.workspace.directoryFlow');
  slots.register(
    'conversation.hero.workspace',
    slots.bind(
      (owner: Observable<SlotProps<'conversation.hero.workspace'>>, signal) => ({
        hooks: { workspaces },
        async select(record: WorkspaceRecord) {
          if (!signal.aborted) await owner.getSnapshot().onWorkspaceSelected?.(record.id);
        },
      }),
      'conversation',
    )(function WorkspaceTrigger({
      workspaceId,
      onWorkspaceSelected,
      useWorkspaces,
      select,
      scope,
      signal,
      t,
    }) {
      const records = useWorkspaces((value) => value);
      const anchor = useRef<HTMLButtonElement>(null);
      const [open, setOpen] = useState(false);
      return (
        <div className="workspace-picker">
          <Button
            ref={anchor}
            variant="quiet"
            disabled={!onWorkspaceSelected}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen(true)}
          >
            {records.find((record) => record.id === workspaceId)?.name ?? t('chooseWorkspace')}
          </Button>
          <HeroPicker
            scope={scope}
            signal={signal}
            open={open && !!onWorkspaceSelected}
            anchorRef={anchor}
            selectedId={workspaceId}
            onClose={() => setOpen(false)}
            onPick={async (record) => {
              await select(record);
              setOpen(false);
            }}
          />
        </div>
      );
    }),
    { children: { 'conversation.hero.workspace.directoryFlow': { kind: 'single', scope: 'root' } } },
  );
  slots.register(
    'conversation.session.header.utilities',
    slots.bind(
      (owner: Observable<SlotProps<'conversation.session.header.utilities'>>) => ({
        hooks: { sessions, workspaces, owner },
      }),
      'conversation',
    )(function WorkspaceBadge({ useSessions, useWorkspaces, useOwner }) {
      const sessionId = useOwner((value) => value.scope.sessionId);
      const workspaceId = useSessions((values) => values.find((item) => item.id === sessionId)?.workspaceId);
      const workspace = useWorkspaces((values) => values.find((item) => item.id === workspaceId));
      if (!workspace) return null;
      return (
        <div className="workspace-button ui-row" title={workspace.path}>
          <FileTypeIcon path={workspace.path} kind="directory" />
          <small className="ui-truncate ui-meta">{workspace.path}</small>
        </div>
      );
    }),
    { id: 'workspace', order: -100 },
  );
  slots.registerFactory(
    'workspace.toast.content',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'workspace.toast.content'>>) => ({}),
      'conversation',
    )(function WorkspaceToast({ seq, message, tone, holdMs, actions, onDone, text }) {
      return (
        <Toast
          key={seq}
          message={text(message)}
          tone={tone}
          holdMs={holdMs}
          onDone={onDone}
          actions={actions?.map(({ label, onClick }) => ({ label: text(label), onClick }))}
        />
      );
    }),
    { scope: 'root', slots: {} },
  );
  let notice: (WorkspaceNotice & { seq: number }) | undefined;
  let sequence = 0;
  const { subscribe, notify } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  function dismiss(seq: number) {
    if (notice?.seq !== seq) return;
    notice = undefined;
    notify();
  }
  ctx.on('workspace/notice', (value) => {
    notice = { ...value, seq: ++sequence };
    notify();
  });
  slots.register(
    'shell.overlay',
    slots.bind(
      (_owner: Observable<SlotViewProps<'root'>>) => ({
        hooks: { notice: { getSnapshot: () => notice, subscribe } },
        dismiss,
      }),
      'conversation',
    )(function Notice({ useNotice, dismiss }) {
      const notice = useNotice((value) => value);
      if (!notice) return null;
      return (
        <Slot
          name="workspace.toast"
          entryKey={notice.kind}
          owner={{ ...notice, dismiss: () => dismiss(notice.seq) }}
        />
      );
    }),
    { id: 'workspace.notice', children: { 'workspace.toast': { kind: 'keyed', scope: 'root' } } },
  );
  const Notice = slots.bind(
    (_owner: Observable<SlotProps<'workspace.toast'>>) => ({
      Toast: slots.factory('workspace.toast.content'),
    }),
    'conversation',
  )(function WorkspaceNotice({ seq, dismiss, Toast, ...notice }) {
    let message: string;
    switch (notice.kind) {
      case 'exported':
        message = notice.t('exportedNotice', { count: notice.sessionIds.length });
        break;
      case 'deleted':
        message = notice.t('deletedNotice', { count: notice.sessionIds.length });
        break;
      case 'created':
        message = notice.t('createdNotice', { name: notice.workspace.name });
        break;
      case 'workspace-deleted':
        message = notice.t('workspaceDeletedNotice', { name: notice.workspace.name });
        break;
      case 'failed':
        message = notice.message;
        break;
    }
    return (
      <Toast
        seq={seq}
        message={message}
        tone={notice.kind === 'failed' ? 'warning' : 'success'}
        holdMs={notice.kind === 'failed' ? 8000 : undefined}
        onDone={dismiss}
      />
    );
  });
  for (const key of ['exported', 'deleted', 'created', 'workspace-deleted', 'failed'] as const)
    slots.register('workspace.toast', Notice, { key });
}
