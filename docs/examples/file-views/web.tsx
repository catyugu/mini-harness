import { useState } from 'react';
import type { Context } from 'mini-harness/cordis';
import type { Observable } from 'mini-harness/ui-runtime/observable';
import type { SlotProps } from 'mini-harness/ui-slots';
import type { DocumentBodyOwner, OfficeNativeOwner } from 'mini-harness/file-preview/views';
import type { TreeEntry } from 'mini-harness/files/views';
import type {} from 'mini-harness/ui-layout';
import type {} from 'mini-harness/conversation/session-data';
import type {} from 'mini-harness/conversation/selection';
import { Button } from 'mini-harness/ui-components';
import { createResourceProvider } from 'mini-harness/ui-runtime/resource';
export const inject = [
  'miniSlots',
  'miniTabs',
  'miniFilePreview',
  'miniFileTree',
  'miniSessions',
  'miniSelection',
  'locale',
];

export function apply(ctx: Context) {
  const slots = ctx.miniSlots;
  const revisions = new WeakMap<object, number>();
  let revision = 0;
  const reads = createResourceProvider(
    {
      key(owner: DocumentBodyOwner) {
        if (!revisions.has(owner.content)) revisions.set(owner.content, ++revision);
        return owner.resourceAddress + ':' + revisions.get(owner.content);
      },
      load: (owner, signal) => owner.read(signal),
    },
    ctx.fiber,
  );
  let stale: (() => void) | undefined;
  function viewer(label: string, native = false) {
    return slots.bind(
      (owner: Observable<DocumentBodyOwner | OfficeNativeOwner>, signal) => ({
        hooks: { bytes: reads.follow(owner, signal) },
        fallback() {
          const value = owner.getSnapshot();
          if ('onNativeUnavailable' in value) value.onNativeUnavailable();
        },
        keep() {
          const value = owner.getSnapshot();
          if ('onNativeUnavailable' in value) stale = value.onNativeUnavailable;
        },
      }),
      ({ useBytes, fallback, keep }) => {
        const { data, error } = useBytes((value) => value);
        return (
          <section aria-label={label}>
            <p>
              {label}: {data ? [...data].join(',') : String(error ?? 'Loading')}
            </p>
            {native && <Button onClick={fallback}>Use Office fallback</Button>}
            {native && <Button onClick={keep}>Keep native callback</Button>}
          </section>
        );
      },
      'common',
    );
  }
  const Native = viewer('Native Office', true);
  const action = ({ reload }: DocumentBodyOwner) => <Button onClick={reload}>Reload native Office</Button>;
  let nativeDisposers: Array<() => void> | undefined;
  function restore() {
    if (!nativeDisposers)
      nativeDisposers = [
        slots.register('sidebar.right.tab.document.office.native', Native, {}),
        slots.register('sidebar.right.tab.document.office.native.action', action, {}),
      ];
  }
  function unload() {
    nativeDisposers?.forEach((dispose) => dispose());
    nativeDisposers = undefined;
  }
  restore();
  slots.register('sidebar.right.tab.document.office.spreadsheet', viewer('Spreadsheet Office'), {
    key: 'office',
  });
  slots.register('sidebar.right.tab.document.office.pdf', viewer('PDF Office'), { key: 'office' });
  slots.register('sidebar.right.tab.document', viewer('Custom document'), { key: 'special' });
  slots.register(
    'sidebar.right.tab.document.action',
    ({ reload }) => <Button onClick={reload}>Reload custom document</Button>,
    { key: 'special' },
  );
  const parent = slots.bind(
    (owner: Observable<SlotProps<'sidebar.right.tab.document.actions'>>) => ({
      browse() {
        const { workspaceId, resource } = owner.getSnapshot();
        const slash = resource.path.lastIndexOf('/');
        ctx.miniFileTree.open(slash < 0 ? '.' : resource.path.slice(0, slash), { workspaceId });
      },
    }),
    ({ absolutePath, browse }) => (
      <Button title={absolutePath} onClick={browse}>
        Browse document parent
      </Button>
    ),
    'common',
  );
  slots.register('sidebar.right.tab.document.actions', parent, { id: 'fixture.parent' });
  slots.register('sidebar.right.tab.document.unpreviewable', parent, { id: 'fixture.unavailable' });
  slots.register(
    'sidebar.right.tab.files.actions',
    ({ absolutePath, scope }) => (
      <>
        <output aria-label="Files absolute path">{absolutePath}</output>
        <output aria-label="Explorer scope">{scope.kind === 'session' ? scope.sessionId : 'root'}</output>
      </>
    ),
    { id: 'fixture.path' },
  );
  slots.register(
    'sidebar.footer.action',
    () => (
      <div>
        <Button onClick={unload}>Unload native viewer</Button>
        <Button onClick={restore}>Restore native viewer</Button>
        <Button onClick={() => stale?.()}>Report stale failure</Button>
      </div>
    ),
    { id: 'fixture.office' },
  );

  slots.register(
    'sidebar.footer.action',
    slots.bind(
      (_owner: Observable<SlotProps<'sidebar.footer.action'>>) => ({
        hooks: { sessions: ctx.miniSessions },
        select: (id: string) => ctx.miniSelection.selectConversation(id),
        openSession(id: string) {
          const session = ctx.miniSessions.find(id);
          if (session?.workspaceId)
            ctx.miniFileTree.open('.', { workspaceId: session.workspaceId, sessionId: id });
        },
      }),
      ({ useSessions, select, openSession }) => (
        <div>
          {useSessions((values) => values).map(({ id }) => (
            <div key={id}>
              <Button onClick={() => select(id)}>Select session {id}</Button>
              <Button onClick={() => openSession(id)}>Files for {id}</Button>
            </div>
          ))}
        </div>
      ),
      'common',
    ),
    { id: 'fixture.session-files' },
  );

  const Left = slots.factory('sidebar.files.tree', {
    accessory: ({ entry }) => <span>Left accessory: {entry.name}</span>,
  });
  const Right = slots.factory('sidebar.files.tree', {
    accessory: ({ entry }) => <span>Right accessory: {entry.name}</span>,
  });
  const entries = [
    { path: 'docs/native.docx', name: 'native.docx' },
    { path: 'docs/book.xlsx', name: 'book.xlsx' },
  ];
  const treeTab = ctx.miniTabs.register('fixture.files', { title: () => 'Extension trees' });
  slots.register(
    'sidebar.right.pane.tab',
    slots.bind(
      (owner: Observable<SlotProps<'sidebar.right.pane.tab'>>) => ({
        open(entry: TreeEntry) {
          ctx.miniFilePreview.open({
            kind: 'workspace',
            workspaceId: owner.getSnapshot().workspaceId,
            path: entry.path,
          });
        },
      }),
      function Trees({ open }) {
        const [left, setLeft] = useState(['docs']);
        const [right, setRight] = useState<string[]>([]);
        return (
          <div>
            <section aria-label="Left tree">
              <Left
                root="."
                entries={entries}
                expanded={left}
                onToggle={(entry, expanded) =>
                  setLeft(expanded ? [...left, entry.path] : left.filter((path) => path !== entry.path))
                }
                onOpen={open}
              />
            </section>
            <section aria-label="Right tree">
              <Right
                root="."
                entries={entries}
                expanded={right}
                onToggle={(entry, expanded) =>
                  setRight(expanded ? [...right, entry.path] : right.filter((path) => path !== entry.path))
                }
                onOpen={open}
              />
            </section>
          </div>
        );
      },
      'common',
    ),
    { key: 'fixture.files' },
  );
  slots.register(
    'sidebar.right.tab.guide.entry',
    ({ open }) => <Button onClick={open}>Extension trees</Button>,
    {
      key: 'fixture.files',
      metadata: {
        title: 'Extension trees',
        open(workspaceId) {
          treeTab.open({ owner: workspaceId, key: 'trees', data: null });
        },
      },
    },
  );
}
