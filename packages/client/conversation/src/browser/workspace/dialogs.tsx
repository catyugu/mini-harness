import { useEffect, useRef, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { DirectoryListing } from '@mini-harness/client-workspaces/browser/api';
import type { DialogViewProps } from '@mini-harness/ui-layout/browser/api';
import { Button, Icon } from '@mini-harness/ui-components';
import { en, zh } from '../locale.ts';

type AddWorkspace = (record: WorkspaceRecord) => void;
type PickerProps = DialogViewProps<{ path: string; onAdd: AddWorkspace }>;

export function workspaceDialogs(ctx: Context, sessions: () => readonly { workspaceId: string | null }[]) {
  const { miniWorkspaces: workspaces, miniDialogs: dialogs, miniSlots: slots } = ctx;
  const signal = ctx.fiber.signal;
  const t = ctx.locale.bind('conversation');
  function createPicker(owner: PickerProps) {
    let state: {
      path: string;
      listing: DirectoryListing | undefined;
      busy: boolean;
      saving: boolean;
      status: unknown;
    } = {
      path: owner.data.path,
      listing: undefined,
      busy: false,
      saving: false,
      status: undefined,
    };
    let browsing: AbortController | undefined;
    const listeners = new Set<() => void>();
    function update(patch: Partial<typeof state>) {
      if (owner.signal.aborted) return;
      state = { ...state, ...patch };
      for (const notify of listeners) {
        try {
          notify();
        } catch (error) {
          ctx.logger.error(error);
        }
      }
    }
    async function browse(path: string) {
      browsing?.abort();
      browsing = new AbortController();
      const lifetime = AbortSignal.any([browsing.signal, owner.signal]);
      update({ busy: true, status: undefined });
      try {
        const listing = await workspaces.browse(path, lifetime);
        if (!lifetime.aborted) update({ listing, path: listing.path });
      } catch (error) {
        if (!lifetime.aborted) update({ status: error });
      } finally {
        if (!lifetime.aborted) update({ busy: false });
      }
    }
    owner.signal.addEventListener(
      'abort',
      () => {
        browsing?.abort();
        listeners.clear();
      },
      { once: true },
    );
    void browse(owner.data.path);
    return {
      getSnapshot: () => state,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      browse,
      edit(path: string) {
        browsing?.abort();
        update({ path, listing: undefined, busy: false });
      },
      async save() {
        if (owner.signal.aborted || state.saving) return;
        update({ saving: true, status: undefined });
        try {
          const record = await workspaces.create(state.path.trim());
          if (!owner.signal.aborted) {
            owner.close();
            owner.data.onAdd(record);
          }
        } catch (error) {
          update({ status: error });
        } finally {
          update({ saving: false });
        }
      },
    };
  }
  const models = new WeakMap<AbortSignal, ReturnType<typeof createPicker>>();
  const picker = dialogs.create<{ path: string; onAdd: AddWorkspace }>(
    { en: en.addWorkspace, zh: zh.addWorkspace },
    slots.bind(
      (owner: PickerProps) => {
        let model = models.get(owner.signal);
        if (!model) {
          model = createPicker(owner);
          models.set(owner.signal, model);
        }
        return { hooks: { picker: model }, browse: model.browse, edit: model.edit, save: model.save };
      },
      function WorkspacePicker({ usePicker, browse, edit, save, t, formatError }) {
        const { path, listing, busy, saving, status } = usePicker((value) => value);
        return (
          <form
            className="workspace-form"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <label className="ui-field">
              <span>{t('absolutePath')}</span>
              <input
                name="path"
                required
                value={path}
                onChange={({ currentTarget }) => edit(currentTarget.value)}
              />
            </label>
            <div className="ui-actions">
              <Button
                variant="quiet"
                disabled={!listing?.parent}
                onClick={() => {
                  if (listing?.parent) void browse(listing.parent);
                }}
              >
                {t('up')}
              </Button>
              <Button onClick={() => void browse(path)}>{t('browse')}</Button>
            </div>
            <div className="directory-list" aria-label={t('subdirectories')} aria-busy={busy || undefined}>
              {listing?.directories.map((entry) => (
                <Button
                  key={entry.path}
                  variant="quiet"
                  className="file-entry"
                  onClick={() => void browse(entry.path)}
                >
                  <Icon name="folder" />
                  <span>{entry.name}</span>
                </Button>
              ))}
              {listing && !listing.directories.length && t('noSubdirectories')}
            </div>
            <p className="form-error" role="status">
              {status === undefined ? '' : formatError(status)}
            </p>
            <Button variant="primary" type="submit" disabled={saving}>
              {t('addWorkspace')}
            </Button>
          </form>
        );
      },
      'conversation',
    ),
  );

  const editor = dialogs.create<WorkspaceRecord>(
    { en: en.renameWorkspace, zh: zh.renameWorkspace },
    slots.bind(
      (owner: DialogViewProps<WorkspaceRecord>) => ({
        save: (name: string) => workspaces.rename(owner.data.id, name),
      }),
      function RenameWorkspace({ data, signal, close, save, t, formatError }) {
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
      },
      'conversation',
    ),
    'workspace-rename-dialog',
  );

  return {
    open(record: WorkspaceRecord | undefined, onAdd: AddWorkspace) {
      picker.open({ path: record?.path ?? '', onAdd });
    },
    rename: editor.open,
    async remove(record: WorkspaceRecord) {
      const count = sessions().filter((session) => session.workspaceId === record.id).length;
      if (
        await dialogs.confirm(t('deleteWorkspaceConfirm', { name: record.name, count }), {
          title: t('deleteWorkspace'),
          signal,
        })
      )
        await workspaces.remove(record.id);
    },
  };
}
