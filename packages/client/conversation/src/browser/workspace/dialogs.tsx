import { useEffect, useRef, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { DialogViewProps } from '@mini-harness/ui-layout/browser/api';
import { Button } from '@mini-harness/ui-components';
import { en, zh } from '../locale.ts';
import type { Observable } from '@mini-harness/ui-runtime/observable';

export function workspaceDialogs(ctx: Context, sessions: () => readonly { workspaceId: string | null }[]) {
  const { miniWorkspaces: workspaces, miniDialogs: dialogs, miniSlots: slots } = ctx;
  const signal = ctx.fiber.signal;
  const t = ctx.locale.bind('conversation');
  const editor = dialogs.create<WorkspaceRecord>(
    { en: en.renameWorkspace, zh: zh.renameWorkspace },
    slots.bind(
      (owner: Observable<DialogViewProps<WorkspaceRecord>>) => ({
        save: (name: string) => workspaces.rename(owner.getSnapshot().data.id, name),
      }),
      'conversation',
    )(function RenameWorkspace({ data, signal, close, save, t, formatError }) {
      const [name, setName] = useState(data.name);
      const [status, setStatus] = useState<unknown>();
      const [saving, setSaving] = useState(false);
      const field = useRef<HTMLInputElement>(null);
      useEffect(() => field.current?.select(), []);
      const disabled = saving || !name.trim() || name.trim() === data.name;
      return (
        <form
          className="workspace-rename-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (disabled || signal.aborted) return;
            setSaving(true);
            try {
              await save(name.trim());
              if (!signal.aborted) close();
            } catch (error) {
              if (!signal.aborted) setStatus(error);
            } finally {
              if (!signal.aborted) setSaving(false);
            }
          }}
        >
          <input
            ref={field}
            className="ui-input"
            name="name"
            required
            maxLength={140}
            autoComplete="off"
            aria-label={t('workspaceName')}
            value={name}
            onChange={({ currentTarget }) => {
              setName(currentTarget.value);
              setStatus(undefined);
            }}
          />
          <p className="form-error" role="status">
            {status === undefined ? '' : formatError(status)}
          </p>
          <div className="ui-actions">
            <Button variant="quiet" onClick={close}>
              {t('cancel')}
            </Button>
            <Button variant="primary" type="submit" disabled={disabled}>
              {t('rename')}
            </Button>
          </div>
        </form>
      );
    }),
    'workspace-rename-dialog',
  );

  return {
    rename: editor.open,
    async remove(record: WorkspaceRecord) {
      const count = sessions().filter((session) => session.workspaceId === record.id).length;
      if (
        await dialogs.confirm(t('deleteWorkspaceConfirm', { name: record.name, count }), {
          title: t('deleteWorkspace'),
          signal,
        })
      ) {
        await workspaces.remove(record.id);
        if (!signal.aborted) ctx.emit('workspace/notice', { kind: 'workspace-deleted', workspace: record });
      }
    },
  };
}
