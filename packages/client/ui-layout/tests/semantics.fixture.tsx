import type { Context } from 'mini-harness/cordis';
import { useRef, useState } from 'react';
import { Button, Icon } from '@mini-harness/ui-components';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotProps, FactoryProps } from '@mini-harness/ui-slots/browser/api';
import type { RightTabViewProps, NoticeHandle } from '../src/browser/api.ts';

type DirectoryListing = Awaited<ReturnType<FactoryProps<'directory.browser.dialog'>['listDirectory']>>;
type RecordState = { id: string; workspaceId: string; data: string; revision: number; aborted: boolean };
export interface HostFixture {
  records(): RecordState[];
  select(workspaceId: string): void;
  open(workspaceId: string, key: string, data: string): void;
  closeOrigin(id: string): void;
  openFromOrigin(id: string): void;
  retainOrigin(id: string): void;
  releaseRetention(): void;
  refreshOrigin(id: string): void;
  empty(region: 'sidebar' | 'rightbar', value: boolean): void;
  guideRenderer(enabled: boolean): void;
  notice(code: string, message: string): boolean;
  dismissOldNotice(): void;
  workspaceNotice(): void;
  replaceDirectorySource(): void;
  resolveOldDirectory(): void;
  cancelNative(): void;
  releaseNative(): void;
  native(): { started: number; aborted: number; picked: string; errors: string[] };
  stats(): { refreshes: number; directoryAborted: number; operations: number; operationAborted: number };
  provideOperations(enabled: boolean): void;
  finishOperation(): void;
  replacePluginTab(): void;
  selection(): string | undefined;
  page(): string | undefined;
}
declare global {
  interface Window {
    hostSemantics: HostFixture;
  }
}

export const inject = [
  'miniSlots',
  'miniTabs',
  'miniNotices',
  'miniWorkspaces',
  'miniSelection',
  'miniSettings',
  'miniPages',
  'locale',
];
export function apply(ctx: Context) {
  const slots = ctx.miniSlots;
  const records = new Map<string, RightTabViewProps<string>>();
  const lifetimes = new Map<string, AbortSignal>();
  const stats = { refreshes: 0, directoryAborted: 0, operations: 0, operationAborted: 0 };
  const native = { started: 0, aborted: 0, picked: '', errors: [] as string[] };
  const changes = createNotifier(ctx.fiber.signal, (error) => ctx.logger.error(error));
  let directorySource = false;
  let nativeOpen = false;
  let nativeBusy = false;
  let nativeChoice: ((path: string) => void) | undefined;
  let oldDirectory: ((value: DirectoryListing) => void) | undefined;
  let finishOperation: (() => void) | undefined;
  let releaseProvider: (() => void) | undefined;
  let oldNotice: NoticeHandle | undefined;
  const empty = new Map<string, () => void>();
  let releaseGuide: (() => void) | undefined;
  let releaseRetained: (() => void) | undefined;
  let retention: AbortController | undefined;
  const opener = ctx.miniTabs.register<string>('fixture.record', {
    title: (value) => 'Record ' + value,
    guide: {
      providerId: 'fixture',
      entries: ['first', 'second'].map((id) => ({
        id,
        title: 'Guide ' + id,
        description: 'Open ' + id,
        open: (owner: string) => opener.open({ owner, key: id, data: id }),
      })),
    },
  });
  const Body = slots.bind((owner: Observable<RightTabViewProps<string>>, signal) => {
    const first = owner.getSnapshot();
    lifetimes.set(first.id, first.recordSignal);
    function remember() {
      records.set(owner.getSnapshot().id, owner.getSnapshot());
    }
    remember();
    const stop = owner.subscribe(remember);
    first.actions.bindCommands({ refresh: () => stats.refreshes++ }, signal);
    signal.addEventListener('abort', stop, { once: true });
    return {};
  }, 'common')(function RecordView({ id, data, navigation, workspaceId, recordSignal, active, visible }) {
    return (
      <p
        data-record={id}
        data-workspace={workspaceId}
        data-revision={navigation.revision}
        data-aborted={recordSignal.aborted}
        data-active={active}
        data-visible={visible}
      >
        {data}
      </p>
    );
  });
  // The registered type owns string payloads; this is the sole erased slot boundary.
  slots.register('sidebar.right.pane.tab', Body as React.ComponentType<RightTabViewProps<unknown>>, {
    key: 'fixture.record',
  });
  function guideRenderer(enabled: boolean) {
    releaseGuide?.();
    releaseGuide = enabled
      ? slots.register(
          'sidebar.right.tab.guide.entry',
          function Guide({ entryId, kind, title, description, open }) {
            return (
              <Button onClick={open} data-guide={entryId} data-kind={kind}>
                {title}: {description}
              </Button>
            );
          },
          { key: 'fixture', priority: 100 },
        )
      : undefined;
  }
  guideRenderer(true);
  slots.register(
    'shell.quota-notice',
    slots.bind((owner: Observable<SlotProps<'shell.quota-notice'> & { matched: true }>, signal) => {
      const release = owner.getSnapshot().keepOpen();
      signal.addEventListener('abort', release, { once: true });
      return { release };
    }, 'common')(function HeldNotice({ message, dismiss, release }) {
      return (
        <section aria-label="Held notice">
          <p>{message}</p>
          <Button onClick={release}>Release notice</Button>
          <Button onClick={dismiss}>Dismiss notice</Button>
        </section>
      );
    }),
    { id: 'fixture.hold', priority: 100, select: ({ code }) => (code === 'held' ? true : undefined) },
  );
  slots.register(
    'workspace.toast',
    slots.bind(
      (_owner: Observable<SlotProps<'workspace.toast', 'created'>>) => ({
        Content: slots.factory('workspace.toast.content'),
      }),
      'common',
    )(function Created({ workspace, seq, dismiss, Content }) {
      return (
        <Content
          seq={seq}
          message={'Created ' + workspace.name}
          tone="success"
          holdMs={60_000}
          actions={[{ label: 'Acknowledge workspace', onClick: dismiss }]}
          onDone={dismiss}
        />
      );
    }),
    { key: 'created', priority: 100 },
  );

  const listA = (_path: string | undefined, signal: AbortSignal) =>
    new Promise<DirectoryListing>((resolve) => {
      oldDirectory = resolve;
      signal.addEventListener('abort', () => stats.directoryAborted++, { once: true });
    });
  const listB = async (path: string | undefined): Promise<DirectoryListing> => ({
    path: path ?? '/foreign',
    parent: null,
    directories:
      path === '/foreign' || path === undefined ? [{ name: 'Foreign B', path: '/foreign/child' }] : [],
  });
  const choose = (signal: AbortSignal) =>
    new Promise<string>((resolve) => {
      native.started++;
      nativeChoice = resolve;
      signal.addEventListener('abort', () => native.aborted++, { once: true });
    });
  const Main = slots.bind(
    (_owner: Observable<SlotProps<'main'>>) => ({
      hooks: {
        source: { getSnapshot: () => directorySource, subscribe: changes.subscribe },
        nativeOpen: { getSnapshot: () => nativeOpen, subscribe: changes.subscribe },
        nativeBusy: { getSnapshot: () => nativeBusy, subscribe: changes.subscribe },
      },
      Picker: slots.factory('workspace.picker'),
      Directory: slots.factory('directory.browser.dialog'),
      Native: slots.factory('directory.browser.native'),
      listA,
      listB,
      choose,
      createDirectory: async (path: string, name: string) => path + '/' + name,
      startNative() {
        nativeOpen = true;
        nativeBusy = true;
        changes.notify();
      },
      pickedNative(path: string) {
        native.picked = path;
        nativeOpen = false;
        changes.notify();
      },
      cancelNative() {
        nativeOpen = false;
        changes.notify();
      },
      nativeError(message: string) {
        native.errors.push(message);
      },
      settings: () => ctx.miniSettings.open(),
    }),
    'common',
  )(function Main({
    useSource,
    useNativeOpen,
    useNativeBusy,
    Picker,
    Directory,
    Native,
    listA,
    listB,
    createDirectory,
    choose,
    startNative,
    pickedNative,
    cancelNative,
    nativeError,
    settings,
  }) {
    const source = useSource((value) => value);
    const nativeOpen = useNativeOpen((value) => value);
    const nativeBusy = useNativeBusy((value) => value);
    const anchor = useRef<HTMLButtonElement>(null);
    const [picker, setPicker] = useState(false);
    const [selected, setSelected] = useState<string>();
    const [directory, setDirectory] = useState(false);
    const [picked, setPicked] = useState('');
    return (
      <section aria-label="Host contracts" className="plugin-page">
        <Button ref={anchor} onClick={() => setPicker(true)}>
          Controlled workspace
        </Button>
        <output aria-label="Controlled selection">{selected}</output>
        <Picker
          open={picker}
          anchorRef={anchor}
          selectedId={selected}
          onPick={(workspace) => {
            setSelected(workspace.id);
            setPicker(false);
          }}
          onClose={() => setPicker(false)}
        />
        <Button onClick={() => setDirectory(true)}>Foreign directory</Button>
        <output aria-label="Directory choice">{picked}</output>
        <Directory
          open={directory}
          busy={false}
          initialPath="/foreign"
          listDirectory={source ? listB : listA}
          {...(source ? { createDirectory } : {})}
          onClose={() => setDirectory(false)}
          onOpen={(path) => {
            setPicked(path);
            setDirectory(false);
          }}
        />
        <Button onClick={startNative}>Native directory</Button>
        <Native
          open={nativeOpen}
          busy={nativeBusy}
          choose={choose}
          onPicked={pickedNative}
          onCancel={cancelNative}
          onError={nativeError}
        />
        <Button onClick={settings}>Fixture settings</Button>
      </section>
    );
  });
  slots.register('main', Main, { key: 'host-fixture' });
  slots.register('sidebar.panellist', () => <Icon name="plugin" />, {
    id: 'host-fixture',
    metadata: { title: 'Host contracts' },
  });
  slots.register(
    'settings.section',
    function Preferences({ close }) {
      return (
        <div>
          <p>Section-only primary settings</p>
          <Button onClick={close}>Close fixture settings</Button>
        </div>
      );
    },
    { id: 'unrelated-section-id', metadata: { title: 'Host fixture preferences' } },
  );
  slots.register('settings.general.group', () => <p>General group body</p>, {
    id: 'fixture.group',
    metadata: { title: 'Caller group title' },
  });
  function pluginTab() {
    return slots.register(
      'plugins.tab',
      function Tab({ page, openPage, closePage, openPackage, install, update, busy }) {
        if (page)
          return (
            <section>
              <p>Registry page {page}</p>
              <Button onClick={closePage}>Close registry page</Button>
            </section>
          );
        return (
          <section aria-label="Fixture registry">
            <Button onClick={() => openPage('details')}>Registry details</Button>
            <Button onClick={() => openPackage('@fixture/host-kit')}>Open host package</Button>
            <Button
              disabled={!install || busy}
              onClick={() =>
                install?.({ spec: '@fixture/new@1.0.0', title: 'Fixture new package', version: '1.0.0' })
              }
            >
              Request install
            </Button>
            <Button
              disabled={!update || busy}
              onClick={() =>
                update?.({
                  packageName: '@fixture/host-kit',
                  version: '2.0.0',
                  spec: '@fixture/host-kit@2.0.0',
                })
              }
            >
              Request update
            </Button>
          </section>
        );
      },
      { id: 'fixture.registry', metadata: { title: 'Fixture registry' } },
    );
  }
  let releaseTab = pluginTab();
  const fixture: HostFixture = {
    records: () =>
      [...records.values()].map(({ id, workspaceId, data, navigation }) => ({
        id,
        workspaceId,
        data,
        revision: navigation.revision,
        aborted: lifetimes.get(id)!.aborted,
      })),
    select: (workspaceId) => ctx.miniSelection.selectWorkspace(workspaceId),
    open: (owner, key, data) => opener.open({ owner, key, data }),
    closeOrigin: (id) => records.get(id)!.actions.close(),
    openFromOrigin: (id) => records.get(id)!.actions.open(opener, { key: 'child', data: 'From origin' }),
    refreshOrigin: (id) => records.get(id)!.actions.refresh?.(),
    retainOrigin(id) {
      fixture.releaseRetention();
      const record = records.get(id)!;
      retention = new AbortController();
      const lifetime = retention.signal;
      releaseRetained = slots.register(
        'rightbar.session',
        slots.bind((owner: Observable<SlotProps<'rightbar.session'>>) => {
          if (owner.getSnapshot().workspaceId === record.workspaceId)
            owner.getSnapshot().retainTab(id, lifetime);
          return {};
        }, 'common')(function Retained({ workspaceId, active }) {
          return (
            <p data-retained-session={workspaceId} data-active={active}>
              Retained session
            </p>
          );
        }),
        { priority: 100 },
      );
    },
    releaseRetention() {
      retention?.abort();
      releaseRetained?.();
      releaseRetained = undefined;
    },
    empty(region, value) {
      empty.get(region)?.();
      empty.delete(region);
      if (value)
        empty.set(
          region,
          slots.register(region, () => null, { priority: 900 }),
        );
    },
    guideRenderer,
    notice(code, message) {
      const handle = ctx.miniNotices.show({ code, message });
      oldNotice ??= handle;
      return !!handle;
    },
    dismissOldNotice: () => oldNotice?.dismiss(),
    workspaceNotice() {
      ctx.emit('workspace/notice', { kind: 'created', workspace: ctx.miniWorkspaces.getSnapshot()[0]! });
    },
    replaceDirectorySource() {
      directorySource = true;
      changes.notify();
    },
    resolveOldDirectory() {
      oldDirectory?.({ path: '/wrong', parent: null, directories: [{ name: 'Stale A', path: '/wrong/a' }] });
    },
    cancelNative() {
      nativeOpen = false;
      changes.notify();
      nativeChoice?.('/late');
    },
    releaseNative() {
      nativeBusy = false;
      changes.notify();
    },
    native: () => native,
    stats: () => stats,
    provideOperations(enabled) {
      releaseProvider?.();
      releaseProvider = undefined;
      if (!enabled) return;
      const provider = ctx.plugin({
        provide: ['miniPluginOperations'],
        apply(child) {
          async function* run(_target: unknown, signal: AbortSignal) {
            stats.operations++;
            yield { message: 'Resolved package' };
            await new Promise<void>((resolve) => {
              const abort = () => {
                stats.operationAborted++;
                resolve();
              };
              finishOperation = () => {
                signal.removeEventListener('abort', abort);
                resolve();
              };
              signal.addEventListener('abort', abort, { once: true });
            });
            if (!signal.aborted) yield { message: 'Installed package' };
          }
          child.provide('miniPluginOperations', { install: run, update: run });
        },
      });
      releaseProvider = () => {
        provider.dispose();
      };
    },
    finishOperation: () => finishOperation?.(),
    replacePluginTab() {
      releaseTab();
      releaseTab = pluginTab();
    },
    selection: () => ctx.miniSelection.getSnapshot().workspaceId,
    page: () => ctx.miniPages.getSnapshot(),
  };
  ctx.effect(() => {
    window.hostSemantics = fixture;
    return () => {
      fixture.releaseRetention();
      releaseProvider?.();
    };
  });
}

export function companion(ctx: Context) {
  ctx.miniSlots.register(
    'settings.section',
    function Companion({ close }) {
      return (
        <div>
          <p>Section-only companion settings</p>
          <Button onClick={close}>Close companion settings</Button>
        </div>
      );
    },
    { id: 'companion-preferences', metadata: { title: 'Companion preferences' } },
  );
}
