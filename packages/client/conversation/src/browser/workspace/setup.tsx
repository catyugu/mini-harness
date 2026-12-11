import { useEffect, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { SlotViewProps, SlotProps, FactoryViewProps } from '@mini-harness/ui-slots/browser/api';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { LocalizedText } from '@mini-harness/plugin-api/descriptor';
import { Button, FileTypeIcon, Select } from '@mini-harness/ui-components';
import { registerDirectoryBrowsers } from './directory.tsx';
import type {} from '../navigation-api.ts';

type DirectoryFlow = 'workspace.picker.directoryFlow' | 'conversation.hero.workspace.directoryFlow';
export function registerWorkspaceViews(ctx: Context) {
  const {
    miniSelection: selection,
    miniWorkspaces: workspaces,
    miniSessions: sessions,
    miniSlots: slots,
  } = ctx;
  registerDirectoryBrowsers(ctx);
  function picker<P extends SlotViewProps<'root'> & { workspaceId: string | undefined }>(
    flowName: DirectoryFlow,
    pick: (owner: P, record: WorkspaceRecord) => void,
  ) {
    return slots.bind(
      (owner: Observable<P>, signal) => ({
        hooks: { workspaces, flow: slots.outlet(flowName) },
        flow: slots.outlet(flowName),
        select(record: WorkspaceRecord) {
          if (!signal.aborted) pick(owner.getSnapshot(), record);
        },
        async create(path: string) {
          const record = await workspaces.create(path);
          if (!signal.aborted) pick(owner.getSnapshot(), record);
        },
      }),
      function WorkspacePicker({ workspaceId, useWorkspaces, useFlow, flow, select, create, signal, t }) {
        const records = useWorkspaces((value) => value);
        const canAdd = useFlow((value) => value.length > 0);
        const [picking, setPicking] = useState(false);
        useEffect(() => {
          if (!canAdd) setPicking(false);
        }, [canAdd]);
        const selected = records.find((record) => record.id === workspaceId);
        return (
          <div className="workspace-picker">
            <Select
              signal={signal}
              label={t('workspaces')}
              value={workspaceId ?? null}
              variant="quiet"
              options={[
                { value: null, label: t('chooseWorkspace'), disabled: true },
                ...records.map((record) => ({ value: record.id, label: record.name })),
              ]}
              onChange={(id) => {
                const record = records.find((record) => record.id === id);
                if (record) select(record);
              }}
            />
            {canAdd && (
              <Button variant="quiet" onClick={() => setPicking(true)}>
                {t('addWorkspace')}
              </Button>
            )}
            {picking && canAdd && (
              <Slot
                outlet={flow}
                owner={{
                  path: selected?.path ?? '',
                  onCancel: () => setPicking(false),
                  onPick: async (path) => {
                    await create(path);
                    if (!signal.aborted) setPicking(false);
                  },
                }}
              />
            )}
          </div>
        );
      },
      'conversation',
    );
  }
  slots.registerFactory(
    'workspace.picker',
    picker<FactoryViewProps<'workspace.picker'>>('workspace.picker.directoryFlow', (owner, record) =>
      owner.onPick(record),
    ),
    {
      scope: 'root',
      slots: {},
      children: { 'workspace.picker.directoryFlow': { kind: 'single', scope: 'root' } },
    },
  );
  slots.register(
    'conversation.hero.workspace',
    picker<SlotProps<'conversation.hero.workspace'>>(
      'conversation.hero.workspace.directoryFlow',
      (_owner, record) => selection.selectWorkspace(record.id),
    ),
    { children: { 'conversation.hero.workspace.directoryFlow': { kind: 'single', scope: 'root' } } },
  );
  slots.register(
    'conversation.session.header.utilities',
    slots.bind(
      (owner: Observable<SlotProps<'conversation.session.header.utilities'>>) => ({
        hooks: { sessions, workspaces, owner },
      }),
      function WorkspaceBadge({ useSessions, useWorkspaces, useOwner }) {
        const sessionId = useOwner((value) => value.scope.sessionId);
        const workspaceId = useSessions(
          (values) => values.find((item) => item.id === sessionId)?.workspaceId,
        );
        const workspace = useWorkspaces((values) => values.find((item) => item.id === workspaceId));
        if (!workspace) return null;
        return (
          <div className="workspace-button ui-row" title={workspace.path}>
            <FileTypeIcon path={workspace.path} kind="directory" />
            <small className="ui-truncate ui-meta">{workspace.path}</small>
          </div>
        );
      },
      'conversation',
    ),
    { id: 'workspace', order: -100 },
  );
  slots.registerFactory(
    'workspace.toast.content',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'workspace.toast.content'>>) => ({}),
      function WorkspaceToast({ message, dismiss, text, t }) {
        return (
          <div className="workspace-toast" role="status">
            <span>{text(message)}</span>
            <Button variant="quiet" onClick={dismiss}>
              {t('close')}
            </Button>
          </div>
        );
      },
      'conversation',
    ),
    { scope: 'root', slots: {} },
  );
  let message: LocalizedText | undefined;
  const { subscribe, notify } = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  const dismiss = () => {
    message = undefined;
    notify();
  };
  ctx.on('workspace/notice', (value) => {
    message = value;
    notify();
  });
  slots.register(
    'shell.overlay',
    slots.bind(
      (_owner: Observable<SlotViewProps<'root'>>) => ({
        hooks: { notice: { getSnapshot: () => message, subscribe } },
        outlet: slots.outlet('workspace.toast'),
        dismiss,
      }),
      function Notice({ useNotice, outlet, dismiss }) {
        const message = useNotice((value) => value);
        if (message === undefined) return null;
        return <Slot outlet={outlet} entryKey="notice" owner={{ message, dismiss }} />;
      },
      'conversation',
    ),
    { id: 'workspace.notice', children: { 'workspace.toast': { kind: 'keyed', scope: 'root' } } },
  );
  slots.register('workspace.toast', slots.factory('workspace.toast.content'), { key: 'notice' });
}
