import { useEffect, useRef, useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { DirectoryListing } from '@mini-harness/workspaces/browser/api';
import { Button, confirmAction, Icon } from '@mini-harness/ui-components';

type AddWorkspace = (record: WorkspaceRecord) => void;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function workspaceDialogs(ctx: Context, sessions: () => readonly { workspaceId: string | null }[]) {
  const { miniWorkspaces: workspaces, miniDialogs: dialogs } = ctx;
  const signal = ctx.fiber.signal;
  const picker = dialogs.create<{ path: string; onAdd: AddWorkspace }>(
    'Add workspace',
    function WorkspacePicker({ data, signal, close }) {
      const [path, setPath] = useState(data.path);
      const [listing, setListing] = useState<DirectoryListing>();
      const [busy, setBusy] = useState(false);
      const [saving, setSaving] = useState(false);
      const [status, setStatus] = useState('');
      const browsing = useRef<AbortController>(null);

      async function browse(target: string) {
        browsing.current?.abort();
        const controller = new AbortController();
        browsing.current = controller;
        const lifetime = AbortSignal.any([controller.signal, signal]);
        setStatus('');
        setBusy(true);
        try {
          const result = await workspaces.browse(target, lifetime);
          if (!lifetime.aborted) {
            setPath(result.path);
            setListing(result);
          }
        } catch (error) {
          if (!lifetime.aborted) setStatus(message(error));
        } finally {
          if (!lifetime.aborted) setBusy(false);
        }
      }

      useEffect(() => {
        void browse(data.path);
        return () => browsing.current?.abort();
      }, [data.path, signal]);

      return (
        <form
          className="workspace-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (signal.aborted || saving) return;
            setSaving(true);
            try {
              const record = await workspaces.create(path.trim());
              if (!signal.aborted) {
                close();
                data.onAdd(record);
              }
            } catch (error) {
              if (!signal.aborted) setStatus(message(error));
            } finally {
              if (!signal.aborted) setSaving(false);
            }
          }}
        >
          <label className="ui-field">
            <span>Absolute directory path</span>
            <input
              name="path"
              required
              value={path}
              onChange={({ currentTarget }) => {
                browsing.current?.abort();
                setPath(currentTarget.value);
                setListing(undefined);
                setBusy(false);
              }}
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
              Up
            </Button>
            <Button onClick={() => void browse(path)}>Browse</Button>
          </div>
          <div className="directory-list" aria-label="Subdirectories" aria-busy={busy || undefined}>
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
            {listing && !listing.directories.length && 'No subdirectories'}
          </div>
          <p className="form-error" role="status">
            {status}
          </p>
          <Button variant="primary" type="submit" disabled={saving}>
            Add workspace
          </Button>
        </form>
      );
    },
  );

  const editor = dialogs.create<WorkspaceRecord>(
    'Rename workspace',
    function RenameWorkspace({ data, signal, close }) {
      const [name, setName] = useState(data.name);
      const [status, setStatus] = useState('');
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
              await workspaces.rename(data.id, name.trim());
              if (!signal.aborted) close();
            } catch (error) {
              if (!signal.aborted) setStatus(message(error));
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
            aria-label="Workspace name"
            value={name}
            onChange={({ currentTarget }) => {
              setName(currentTarget.value);
              setStatus('');
            }}
          />
          <p className="form-error" role="status">
            {status}
          </p>
          <div className="ui-actions">
            <Button variant="quiet" onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={disabled}>
              Rename
            </Button>
          </div>
        </form>
      );
    },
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
        !(await confirmAction(
          'Permanently delete workspace "' +
            record.name +
            '" and its ' +
            count +
            ' conversation' +
            (count === 1 ? '' : 's') +
            ' (including child conversations)? Workspace files will be kept.',
          { title: 'Delete workspace', signal },
        ))
      )
        return;
      await workspaces.remove(record.id);
    },
  };
}
