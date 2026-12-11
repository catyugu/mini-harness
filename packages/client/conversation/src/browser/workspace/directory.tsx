import { useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { FactoryViewProps } from '@mini-harness/ui-slots/browser/api';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { DirectoryListing } from '@mini-harness/client-workspaces/browser/api';
import { Button, Field, FileTypeIcon, ModalDialog } from '@mini-harness/ui-components';

export function registerDirectoryBrowsers(ctx: Context) {
  const { miniSlots: slots, miniWorkspaces: workspaces } = ctx;
  const Dialog = slots.bind((owner: Observable<FactoryViewProps<'directory.browser.dialog'>>, signal) => {
    let state: { path: string; listing?: DirectoryListing | undefined; pending: boolean; error?: unknown } = {
      path: owner.getSnapshot().initialPath ?? '',
      pending: false,
    };
    let pending: AbortController | undefined;
    const { notify, subscribe } = createNotifier(signal, (error) => ctx.logger.error(error));
    function update(patch: Partial<typeof state>) {
      if (signal.aborted) return;
      state = { ...state, ...patch };
      notify();
    }
    function cancel() {
      pending?.abort();
      pending = undefined;
    }
    async function request(run: (lifetime: AbortSignal) => Promise<DirectoryListing | undefined>) {
      cancel();
      pending = new AbortController();
      const lifetime = AbortSignal.any([signal, pending.signal]);
      update({ pending: true, error: undefined });
      try {
        const listing = await run(lifetime);
        if (!lifetime.aborted && listing) update({ listing, path: listing.path });
      } catch (error) {
        if (!lifetime.aborted) update({ error });
      } finally {
        if (!lifetime.aborted) update({ pending: false });
      }
    }
    function browse(path?: string) {
      const input = owner.getSnapshot();
      if (input.busy || !input.open) return Promise.resolve();
      return request((lifetime) => input.listDirectory(path, lifetime));
    }
    let previous:
      | Pick<
          FactoryViewProps<'directory.browser.dialog'>,
          'open' | 'listDirectory' | 'createDirectory' | 'initialPath'
        >
      | undefined;
    let initialQueued = false;
    function follow() {
      const input = owner.getSnapshot();
      if (
        previous?.open !== input.open ||
        previous.listDirectory !== input.listDirectory ||
        previous.createDirectory !== input.createDirectory ||
        previous.initialPath !== input.initialPath
      ) {
        previous = input;
        cancel();
        update({ path: input.initialPath ?? '', listing: undefined, pending: false, error: undefined });
        initialQueued = input.open;
      }
      if (initialQueued && !input.busy) {
        initialQueued = false;
        void browse(input.initialPath);
      }
    }
    const stop = owner.subscribe(follow);
    signal.addEventListener(
      'abort',
      () => {
        stop();
        cancel();
      },
      { once: true },
    );
    follow();
    return {
      hooks: { directory: { getSnapshot: () => state, subscribe } },
      browse,
      edit(path: string) {
        cancel();
        update({ path, listing: undefined, pending: false });
      },
      save() {
        const input = owner.getSnapshot();
        if (input.busy || state.pending || !input.open || !state.listing) return Promise.resolve();
        const path = state.listing.path;
        return request(async () => {
          await input.onOpen(path);
          return undefined;
        });
      },
      create(name: string) {
        const input = owner.getSnapshot();
        if (
          !input.createDirectory ||
          !state.listing ||
          !name.trim() ||
          input.busy ||
          state.pending ||
          !input.open
        )
          return Promise.resolve();
        const path = state.listing.path;
        const create = input.createDirectory;
        return request(async (lifetime) => {
          const created = await create(path, name.trim(), lifetime);
          if (!lifetime.aborted) return input.listDirectory(created, lifetime);
        });
      },
    };
  }, 'conversation')(function DirectoryDialog({
    open,
    busy,
    createDirectory,
    onClose,
    useDirectory,
    browse,
    edit,
    save,
    create,
    t,
    formatError,
  }) {
    const { path, listing, pending: loading, error } = useDirectory((value) => value);
    const [folderName, setFolderName] = useState('');
    if (!open) return null;
    return (
      <ModalDialog title={t('chooseDirectory')} closeLabel={t('close')} close={onClose}>
        <form
          className="workspace-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy || loading} className="ui-fieldset">
            <Field label={t('absolutePath')}>
              <input
                name="path"
                required
                value={path}
                onChange={({ currentTarget }) => edit(currentTarget.value)}
              />
            </Field>
            <div className="ui-actions">
              <Button
                variant="quiet"
                disabled={!listing?.parent || loading}
                onClick={() => {
                  if (listing?.parent) void browse(listing.parent);
                }}
              >
                {t('up')}
              </Button>
              <Button disabled={loading} onClick={() => void browse(path || undefined)}>
                {t('browse')}
              </Button>
            </div>
            <div className="directory-list" aria-label={t('subdirectories')} aria-busy={loading || undefined}>
              {listing?.directories.map((entry) => (
                <Button
                  key={entry.path}
                  variant="quiet"
                  className="ui-list-item ui-row"
                  disabled={loading}
                  onClick={() => void browse(entry.path)}
                >
                  <FileTypeIcon path={entry.path} kind="directory" />
                  <span>{entry.name}</span>
                </Button>
              ))}
              {listing && !listing.directories.length && t('noSubdirectories')}
            </div>
            {createDirectory && (
              <div className="ui-actions">
                <Field label={t('folderName')}>
                  <input
                    value={folderName}
                    onChange={({ currentTarget }) => setFolderName(currentTarget.value)}
                  />
                </Field>
                <Button
                  disabled={loading || !listing || !folderName.trim()}
                  onClick={() => {
                    void create(folderName);
                    setFolderName('');
                  }}
                >
                  {t('createFolder')}
                </Button>
              </div>
            )}
            <p className="form-error" role="status">
              {error === undefined ? '' : formatError(error)}
            </p>
            <Button variant="primary" type="submit" disabled={loading || !listing}>
              {t('openDirectory')}
            </Button>
          </fieldset>
        </form>
      </ModalDialog>
    );
  });
  slots.registerFactory('directory.browser.dialog', Dialog, { scope: 'root', slots: {} });
  slots.registerFactory(
    'directory.browser.web',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'directory.browser.web'>>) => ({
        Dialog: slots.factory('directory.browser.dialog'),
        listDirectory: (path: string | undefined, signal: AbortSignal) =>
          workspaces.browse(path ?? '', signal),
      }),
      'conversation',
    )(function WorkspaceDirectory({ open, busy, initialPath, onPicked, onCancel, Dialog, listDirectory }) {
      return (
        <Dialog
          open={open}
          busy={busy}
          initialPath={initialPath}
          listDirectory={listDirectory}
          onOpen={onPicked}
          onClose={onCancel}
        />
      );
    }),
    { scope: 'root', slots: {} },
  );
  slots.registerFactory(
    'directory.browser.native',
    slots.bind((owner: Observable<FactoryViewProps<'directory.browser.native'>>, signal) => {
      let previous:
        | { open: boolean; choose: FactoryViewProps<'directory.browser.native'>['choose'] }
        | undefined;
      let pending: AbortController | undefined;
      function follow() {
        const input = owner.getSnapshot();
        if (input.open !== previous?.open || input.choose !== previous.choose) {
          previous = input;
          pending?.abort();
          pending = undefined;
        }
        if (!input.open || input.busy || pending) return;
        pending = new AbortController();
        const lifetime = AbortSignal.any([signal, pending.signal]);
        void (async () => {
          const path = await input.choose(lifetime);
          if (lifetime.aborted) return;
          const current = owner.getSnapshot();
          if (path === undefined) current.onCancel();
          else await current.onPicked(path);
        })().catch((error: unknown) => {
          if (!lifetime.aborted) owner.getSnapshot().onError(ctx.locale.formatError(error));
        });
      }
      const stop = owner.subscribe(follow);
      signal.addEventListener(
        'abort',
        () => {
          stop();
          pending?.abort();
        },
        { once: true },
      );
      follow();
      return {};
    }, 'conversation')(function NativeDirectoryBrowser() {
      return null;
    }),
    { scope: 'root', slots: {} },
  );
  slots.registerFactory(
    'directory.browser',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'directory.browser'>>) => ({
        Native: slots.factory('directory.browser.native'),
        Web: slots.factory('directory.browser.web'),
      }),
      'conversation',
    )(function DirectoryPicker({
      choose,
      open,
      busy,
      initialPath,
      onPicked,
      onCancel,
      onError,
      Native,
      Web,
    }) {
      const owner = { open, busy, initialPath, onPicked, onCancel, onError };
      if (choose) return <Native {...owner} choose={choose} />;
      return <Web {...owner} />;
    }),
    { scope: 'root', slots: {} },
  );
  const Flow = slots.factory('directory.browser');
  for (const name of [
    'sidebar.workspaces.directoryFlow',
    'conversation.hero.workspace.directoryFlow',
    'workspace.picker.directoryFlow',
  ] as const)
    slots.register(name, Flow, {});
}
