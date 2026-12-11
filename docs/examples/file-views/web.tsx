import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import type { Context } from 'mini-harness/cordis';
import { createNotifier, type Observable } from 'mini-harness/ui-runtime/observable';
import type { SlotProps } from 'mini-harness/ui-slots';
import type {
  DocumentBodyOwner,
  DocumentSource,
  DocumentTab,
  OfficeNativeOwner,
  OfficePdfOwner,
} from 'mini-harness/file-preview/views';
import type { TreeEntry } from 'mini-harness/files/views';
import type { RightTabViewProps } from 'mini-harness/ui-layout';
import type { PreviewResource } from 'mini-harness/file-preview';
import type {} from 'mini-harness/conversation/session-data';
import type {} from 'mini-harness/conversation/selection';
import { Button } from 'mini-harness/ui-components';
import { createResourceProvider } from 'mini-harness/ui-runtime/resource';
export const inject = ['miniSlots', 'miniTabs', 'miniSessions', 'miniSelection', 'locale'];
export const provide = ['miniOfficeConversion'];

export function apply(ctx: Context) {
  const slots = ctx.miniSlots;
  const notices = createNotifier(ctx.fiber.signal);
  let conversionEvents: readonly string[] = [];
  const event = (value: string) => {
    conversionEvents = [...conversionEvents, value];
    notices.notify();
  };
  const records = new WeakSet<AbortSignal>();
  function watchTab(tab: DocumentTab | undefined, signal: AbortSignal) {
    if (!tab) return;
    signal.addEventListener('abort', () => event(`view-ended:${tab.id}:${tab.navigation.revision}`), {
      once: true,
    });
    if (!records.has(tab.recordSignal)) {
      records.add(tab.recordSignal);
      tab.recordSignal.addEventListener('abort', () => event(`record-ended:${tab.id}`), { once: true });
    }
  }
  const reads = createResourceProvider(
    {
      key: (owner: DocumentBodyOwner) => String(owner.revision.id),
      load: (owner, signal) => owner.readOriginal(signal),
    },
    ctx.fiber,
  );
  let stale: (() => void) | undefined;
  function viewer(label: string, native = false) {
    return slots.bind((owner: Observable<DocumentBodyOwner | OfficeNativeOwner>, signal) => {
      const { tab } = owner.getSnapshot();
      watchTab(tab, signal);
      return {
        hooks: { bytes: reads.follow(owner, signal) },
        fallback() {
          const value = owner.getSnapshot();
          if ('onNativeUnavailable' in value) value.onNativeUnavailable();
        },
        keep() {
          const value = owner.getSnapshot();
          if ('onNativeUnavailable' in value) stale = value.onNativeUnavailable;
        },
      };
    }, 'common')(({ useBytes, fallback, keep, rendererId, revision, tab }) => {
      const { data, error } = useBytes((value) => value);
      return (
        <section
          aria-label={label}
          data-renderer={rendererId}
          data-revision={revision.id}
          data-record={tab?.id}
          data-navigation={tab?.navigation.revision}
          data-visible={tab?.visible}
          data-expanded={tab?.sidebar.expanded}
        >
          <p>
            {label}: {data ? [...data.subarray(0, 8)].join(',') : String(error ?? 'Loading')}
          </p>
          <output aria-label="Original byte count">{data?.length}</output>
          {native && <Button onClick={fallback}>Use Office fallback</Button>}
          {native && <Button onClick={keep}>Keep native callback</Button>}
        </section>
      );
    });
  }
  const Native = viewer('Native Office', true);
  const action = ({ reload, tab, revision }: DocumentBodyOwner) => (
    <>
      <Button onClick={reload}>Reload native Office</Button>
      <output aria-label="Document record">{tab ? `${tab.id}:${tab.navigation.revision}` : 'dialog'}</output>
      <output aria-label="Action revision">{revision.id}</output>
      {tab && <Button onClick={tab.actions.close}>Close document record</Button>}
    </>
  );
  slots.register(
    'sidebar.right.tab.document.office.native.action',
    slots.bind((owner: Observable<SlotProps<'sidebar.right.tab.document.office.native.action'>>, signal) => {
      watchTab(owner.getSnapshot().tab, signal);
      return {};
    }, 'common')(action),
    {},
  );
  let nativeDisposer: (() => void) | undefined;
  function restore() {
    nativeDisposer ??= slots.register('sidebar.right.tab.document.office.native', Native, {});
  }
  function unload() {
    nativeDisposer?.();
    nativeDisposer = undefined;
  }
  restore();
  slots.register('sidebar.right.tab.document.office.spreadsheet', viewer('Spreadsheet Office'), {
    key: 'office',
  });
  slots.register(
    'sidebar.right.tab.document.office.pdf',
    function Pdf({ content, signal }: OfficePdfOwner & SlotProps<'sidebar.right.tab.document.office.pdf'>) {
      const view = useRef<HTMLAnchorElement>(null);
      useLayoutEffect(() => {
        const url = URL.createObjectURL(new Blob([content.data], { type: content.mimeType }));
        const release = () => URL.revokeObjectURL(url);
        view.current!.href = url;
        signal.addEventListener('abort', release, { once: true });
        return () => {
          signal.removeEventListener('abort', release);
          release();
        };
      }, [content.data, content.mimeType, signal]);
      return (
        <section aria-label="PDF Office">
          <p>
            PDF Office: {content.mimeType}, {new TextDecoder().decode(content.data.subarray(0, 8))}
          </p>
          <a ref={view} download="converted.pdf">
            Download converted PDF
          </a>
        </section>
      );
    },
    { key: 'office' },
  );
  let customDisposer: (() => void) | undefined;
  const Custom = viewer('Custom document');
  function restoreCustom() {
    customDisposer ??= slots.register('sidebar.right.tab.document', Custom, {
      key: 'fixture.hex',
      metadata: { extensions: ['special'], title: 'Hex inspector' },
    });
  }
  restoreCustom();
  for (const [id, label, suffix] of [
    ['fixture.text', 'Alternate document', 'special'],
    ['fixture.compound', 'Compound document', 'tar.special'],
  ] as const)
    slots.register('sidebar.right.tab.document', viewer(label), {
      key: id,
      metadata: { extensions: [suffix], title: label },
    });
  for (const key of ['fixture.hex', 'fixture.text', 'fixture.compound'])
    slots.register(
      'sidebar.right.tab.document.action',
      ({ reload, rendererId, revision, tab }) => (
        <Button onClick={reload} data-renderer={rendererId} data-revision={revision.id} data-record={tab?.id}>
          Reload {key}
        </Button>
      ),
      { key },
    );

  let hold = false;
  const pending: Array<() => void> = [];
  let conversionDisposer: (() => void) | undefined;
  function enableConversion() {
    conversionDisposer ??= ctx.provide('miniOfficeConversion', {
      async convert(source: DocumentSource, signal: AbortSignal) {
        const original = await source.readOriginal(signal);
        if (source.resource.kind !== 'workspace')
          throw new Error('This example needs a workspace PDF export.');
        const data = await source.readOriginal(signal, {
          ...source.resource,
          path: source.resource.path + '.pdf',
        });
        event(`loaded:${source.revision.id}:${original.length}`);
        signal.addEventListener('abort', () => event(`released:${source.revision.id}`), { once: true });
        if (hold) {
          hold = false;
          event(`held:${source.revision.id}`);
          await new Promise<void>((resolve) => pending.push(resolve));
          event(`completed:${source.revision.id}:${signal.aborted}`);
        }
        return { data, mimeType: 'application/pdf' as const };
      },
    });
  }
  enableConversion();
  const parent = slots.bind(
    (owner: Observable<SlotProps<'sidebar.right.tab.document.actions'>>) => ({
      browse() {
        const { workspaceId, resource } = owner.getSnapshot();
        const slash = resource.path.lastIndexOf('/');
        ctx.get('miniFileTree')?.open(slash < 0 ? '.' : resource.path.slice(0, slash), { workspaceId });
      },
    }),
    'common',
  )(({ absolutePath, browse, tab, revision }) => (
    <Button
      title={absolutePath}
      onClick={browse}
      data-record={tab?.id}
      data-navigation={tab?.navigation.revision}
      data-revision={revision.id}
    >
      Browse document parent
    </Button>
  ));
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
    slots.bind(
      (_owner: Observable<SlotProps<'sidebar.footer.action'>>) => ({
        hooks: { events: { getSnapshot: () => conversionEvents, subscribe: notices.subscribe } },
        memory(second: boolean) {
          const workspaceId = ctx.miniSelection.getSnapshot().workspaceId;
          if (workspaceId)
            ctx.get('miniFilePreview')?.open(
              {
                kind: 'memory',
                key: 'navigation',
                signal: ctx.fiber.signal,
                name: second ? 'memory-two.special' : 'memory-one.special',
                data: btoa(second ? 'second' : 'one'),
                mimeType: 'application/octet-stream',
              },
              workspaceId,
            );
        },
        fixed(path: string) {
          const workspaceId = ctx.miniSelection.getSnapshot().workspaceId;
          if (workspaceId)
            fixedTab.open({
              owner: workspaceId,
              key: 'document',
              data: { kind: 'workspace', workspaceId, path: 'docs/' + path },
            });
        },
      }),
      'common',
    )(({ useEvents, memory, fixed }) => (
      <div>
        <Button onClick={unload}>Unload native viewer</Button>
        <Button onClick={restore}>Restore native viewer</Button>
        <Button onClick={() => stale?.()}>Report stale failure</Button>
        <details>
          <summary>More document examples</summary>
          <Button
            onClick={() => {
              customDisposer?.();
              customDisposer = undefined;
            }}
          >
            Unload custom viewer
          </Button>
          <Button onClick={restoreCustom}>Restore custom viewer</Button>
          <Button
            onClick={() => {
              conversionDisposer?.();
              conversionDisposer = undefined;
            }}
          >
            Disable PDF conversion
          </Button>
          <Button onClick={enableConversion}>Enable PDF conversion</Button>
          <Button
            onClick={() => {
              hold = true;
            }}
          >
            Hold next conversion
          </Button>
          <Button onClick={() => pending.splice(0).forEach((release) => release())}>
            Release conversions
          </Button>
          <Button onClick={() => memory(false)}>Open memory one</Button>
          <Button onClick={() => memory(true)}>Open memory two</Button>
          <Button onClick={() => fixed('native.docx')}>Open fixed Office</Button>
          <Button onClick={() => fixed('next.docx')}>Replace fixed Office</Button>
          <output aria-label="Preview events">{useEvents((value) => value).join('\n')}</output>
        </details>
      </div>
    )),
    { id: 'fixture.office' },
  );
  const Preview = slots.factory('sidebar.document.preview');
  const fixedTab = ctx.miniTabs.register<PreviewResource>('fixture.preview', {
    title: () => 'Replaceable document',
  });
  const FixedPreview = ({ signal: _signal, scope: _scope, ...tab }: RightTabViewProps<PreviewResource>) => (
    <Preview resource={tab.data} active={tab.active} tab={tab} />
  );
  // This type owns the transient payload supplied only by the fixedTab opener above.
  slots.register(
    'sidebar.right.pane.tab',
    FixedPreview as ComponentType<SlotProps<'sidebar.right.pane.tab'>>,
    {
      key: 'fixture.preview',
    },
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
            ctx.get('miniFileTree')?.open('.', { workspaceId: session.workspaceId, sessionId: id });
        },
      }),
      'common',
    )(({ useSessions, select, openSession }) => (
      <div>
        {useSessions((values) => values).map(({ id }) => (
          <div key={id}>
            <Button onClick={() => select(id)}>Select session {id}</Button>
            <Button onClick={() => openSession(id)}>Files for {id}</Button>
          </div>
        ))}
      </div>
    )),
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
  const treeTab = ctx.miniTabs.register('fixture.files', {
    title: () => 'Extension trees',
    guide: {
      providerId: 'fixture.files',
      entries: [
        {
          id: 'trees',
          title: 'Extension trees',
          open(workspaceId) {
            treeTab.open({ owner: workspaceId, key: 'trees', data: null });
          },
        },
      ],
    },
  });
  slots.register(
    'sidebar.right.pane.tab',
    slots.bind(
      (owner: Observable<SlotProps<'sidebar.right.pane.tab'>>) => ({
        open(entry: TreeEntry) {
          ctx.get('miniFilePreview')?.open({
            kind: 'workspace',
            workspaceId: owner.getSnapshot().workspaceId,
            path: entry.path,
          });
        },
      }),
      'common',
    )(function Trees({ open }) {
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
    }),
    { key: 'fixture.files' },
  );
  slots.register(
    'sidebar.right.tab.guide.entry',
    ({ open }) => <Button onClick={open}>Extension trees</Button>,
    {
      key: 'fixture.files',
    },
  );
}
