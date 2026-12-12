import css from '../style.module.css';
import { useEffect, useRef, useState } from 'react';
import type { WorkspaceRecord } from '@mini-harness/workspaces/record';
import type { DirectoryListing, WorkspacesData } from '@mini-harness/client-workspaces/browser/api';
import type { PropsLocale } from '@mini-harness/ui-slots/browser/api';
import { Button, FileTypeIcon, Input, MenuItemButton, Modal } from '@mini-harness/ui-primitives';

type Copy = Pick<PropsLocale<'conversation'>, 't' | 'formatError'>;

export function WorkspacePicker({
  path: initialPath,
  create,
  browse,
  close,
  onAdd,
  t,
  formatError,
}: Copy &
  Pick<WorkspacesData, 'create' | 'browse'> & {
    path: string;
    close(): void;
    onAdd(record: WorkspaceRecord): void;
  }) {
  const [path, setPath] = useState(initialPath);
  const [listing, setListing] = useState<DirectoryListing>();
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<unknown>();
  const lifetime = useRef<AbortController>(undefined);
  const request = useRef<AbortController>(undefined);
  async function load(path: string) {
    request.current?.abort();
    request.current = new AbortController();
    const signal = AbortSignal.any([lifetime.current!.signal, request.current.signal]);
    setBusy(true);
    setStatus(undefined);
    try {
      const next = await browse(path, signal);
      if (!signal.aborted) {
        setListing(next);
        setPath(next.path);
      }
    } catch (error) {
      if (!signal.aborted) setStatus(error);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const current = new AbortController();
    lifetime.current = current;
    void load(initialPath);
    return () => current.abort();
  }, []);
  return (
    <Modal open title={t('addWorkspace')} closeLabel={t('close')} onClose={close}>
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
          setStatus(undefined);
          try {
            const record = await create(path.trim());
            if (!signal.aborted) {
              close();
              onAdd(record);
            }
          } catch (error) {
            if (!signal.aborted) setStatus(error);
          } finally {
            if (!signal.aborted) setSaving(false);
          }
        }}
      >
        <label>
          <span>{t('absolutePath')}</span>
          <Input
            name="path"
            required
            value={path}
            onChange={({ currentTarget }) => {
              request.current?.abort();
              setPath(currentTarget.value);
              setListing(undefined);
              setBusy(false);
            }}
          />
        </label>
        <footer>
          <Button
            variant="ghost"
            disabled={!listing?.parent}
            onClick={() => {
              if (listing?.parent) void load(listing.parent);
            }}
          >
            {t('up')}
          </Button>
          <Button onClick={() => void load(path)}>{t('browse')}</Button>
        </footer>
        <div
          className={css['directory-list']!}
          aria-label={t('subdirectories')}
          aria-busy={busy || undefined}
        >
          {listing?.directories.map((entry) => (
            <MenuItemButton key={entry.path} onClick={() => void load(entry.path)}>
              <FileTypeIcon path={entry.path} kind="folder" />
              <span>{entry.name}</span>
            </MenuItemButton>
          ))}
          {listing && !listing.directories.length && t('noSubdirectories')}
        </div>
        <p role="status">{status === undefined ? '' : formatError(status)}</p>
        <Button variant="primary" type="submit" disabled={saving}>
          {t('addWorkspace')}
        </Button>
      </form>
    </Modal>
  );
}

export function RenameWorkspace({
  record,
  save,
  close,
  t,
  formatError,
}: Copy & {
  record: WorkspaceRecord;
  save(id: string, name: string): Promise<void>;
  close(): void;
}) {
  const [name, setName] = useState(record.name);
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
  const disabled = saving || !name.trim() || name.trim() === record.name;
  return (
    <Modal
      open
      title={t('renameWorkspace')}
      closeLabel={t('close')}
      onClose={close}
      className={css['workspace-rename-dialog']!}
    >
      <form
        className={css['workspace-rename-form']!}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
        }}
        onSubmit={async (event) => {
          event.preventDefault();
          const signal = lifetime.current!.signal;
          if (disabled || signal.aborted) return;
          setSaving(true);
          try {
            await save(record.id, name.trim());
            if (!signal.aborted) close();
          } catch (error) {
            if (!signal.aborted) setStatus(error);
          } finally {
            if (!signal.aborted) setSaving(false);
          }
        }}
      >
        <Input
          ref={input}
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
        <p role="status">{status === undefined ? '' : formatError(status)}</p>
        <footer>
          <Button variant="ghost" onClick={close}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" disabled={disabled}>
            {t('rename')}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}
