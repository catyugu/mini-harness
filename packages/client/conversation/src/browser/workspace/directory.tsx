import { useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { FactoryViewProps } from '@mini-harness/ui-slots/browser/api';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { DirectoryListing } from '@mini-harness/client-workspaces/browser/api';
import { Button, Field, FileTypeIcon, ModalDialog } from '@mini-harness/ui-components';
import type { DirectoryBrowserProps } from '../navigation-api.ts';

export function registerDirectoryBrowsers(ctx: Context) {
  const { miniSlots: slots, miniWorkspaces: workspaces } = ctx;
  function browser(owner: Observable<DirectoryBrowserProps>, signal: AbortSignal) {
    let state: {
      path: string;
      listing: DirectoryListing | undefined;
      busy: boolean;
      saving: boolean;
      error: unknown;
    } = { path: owner.getSnapshot().path, listing: undefined, busy: false, saving: false, error: undefined };
    let browsing: AbortController | undefined;
    const { subscribe, notify } = createNotifier(signal, (error) => ctx.logger.error(error));
    const update = (patch: Partial<typeof state>) => {
      if (signal.aborted) return;
      state = { ...state, ...patch };
      notify();
    };
    async function browse(path: string) {
      browsing?.abort();
      browsing = new AbortController();
      const lifetime = AbortSignal.any([signal, browsing.signal]);
      update({ busy: true, error: undefined });
      try {
        const listing = await workspaces.browse(path, lifetime);
        if (!lifetime.aborted) update({ listing, path: listing.path });
      } catch (error) {
        if (!lifetime.aborted) update({ error });
      } finally {
        if (!lifetime.aborted) update({ busy: false });
      }
    }
    void browse(state.path);
    return {
      getSnapshot: () => state,
      subscribe,
      browse,
      edit(path: string) {
        browsing?.abort();
        update({ path, listing: undefined, busy: false });
      },
      async save() {
        if (signal.aborted || state.saving) return;
        update({ saving: true, error: undefined });
        try {
          await owner.getSnapshot().onPick(state.path.trim());
        } catch (error) {
          update({ error });
        } finally {
          update({ saving: false });
        }
      },
    };
  }
  const Web = slots.bind(
    (owner: Observable<FactoryViewProps<'directory.browser.web'>>, signal) => {
      const model = browser(owner, signal);
      return { hooks: { directory: model }, browse: model.browse, edit: model.edit, save: model.save };
    },
    function DirectoryBrowser({ useDirectory, browse, edit, save, t, formatError }) {
      const { path, listing, busy, saving, error } = useDirectory((value) => value);
      return (
        <form
          className="workspace-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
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
                className="ui-list-item ui-row"
                onClick={() => void browse(entry.path)}
              >
                <FileTypeIcon path={entry.path} kind="directory" />
                <span>{entry.name}</span>
              </Button>
            ))}
            {listing && !listing.directories.length && t('noSubdirectories')}
          </div>
          <p className="form-error" role="status">
            {error === undefined ? '' : formatError(error)}
          </p>
          <Button variant="primary" type="submit" disabled={saving}>
            {t('addWorkspace')}
          </Button>
        </form>
      );
    },
    'conversation',
  );
  slots.registerFactory('directory.browser.web', Web, { scope: 'root', slots: {} });
  slots.registerFactory(
    'directory.browser.dialog',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'directory.browser.dialog'>>) => ({
        Browser: slots.factory('directory.browser.web'),
      }),
      function DirectoryDialog({ path, onPick, onCancel, Browser, t }) {
        return (
          <ModalDialog title={t('addWorkspace')} closeLabel={t('close')} close={onCancel}>
            <Browser path={path} onPick={onPick} onCancel={onCancel} />
          </ModalDialog>
        );
      },
      'conversation',
    ),
    { scope: 'root', slots: {} },
  );
  slots.registerFactory(
    'directory.browser.native',
    slots.bind(
      (owner: Observable<FactoryViewProps<'directory.browser.native'>>, signal) => ({
        async request() {
          const path = await owner.getSnapshot().choose(signal);
          if (signal.aborted) return;
          if (path === undefined) owner.getSnapshot().onCancel();
          else await owner.getSnapshot().onPick(path);
        },
      }),
      function NativeDirectoryBrowser({ request, onCancel, signal, t, formatError }) {
        const [busy, setBusy] = useState(false);
        const [error, setError] = useState<unknown>();
        return (
          <ModalDialog title={t('addWorkspace')} closeLabel={t('close')} close={onCancel}>
            <Button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(undefined);
                try {
                  await request();
                } catch (error) {
                  if (!signal.aborted) setError(error);
                } finally {
                  if (!signal.aborted) setBusy(false);
                }
              }}
            >
              {t('browse')}
            </Button>
            <p role="status" className="form-error">
              {error === undefined ? '' : formatError(error)}
            </p>
          </ModalDialog>
        );
      },
      'conversation',
    ),
    { scope: 'root', slots: {} },
  );
  slots.registerFactory(
    'directory.browser',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'directory.browser'>>) => ({
        Native: slots.factory('directory.browser.native'),
        Dialog: slots.factory('directory.browser.dialog'),
      }),
      function DirectoryPicker({ choose, path, onPick, onCancel, Native, Dialog }) {
        if (choose) return <Native choose={choose} path={path} onPick={onPick} onCancel={onCancel} />;
        return <Dialog path={path} onPick={onPick} onCancel={onCancel} />;
      },
      'conversation',
    ),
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
