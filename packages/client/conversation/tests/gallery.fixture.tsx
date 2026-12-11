import { Context } from 'mini-harness/cordis';
import slotsPlugin from '@mini-harness/ui-slots/plugin/ui-slots/client';
import * as componentsPlugin from '@mini-harness/ui-components/plugin/ui-components/client';
import { createNotifier, type Observable } from '@mini-harness/ui-runtime/observable';
import type { SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { en as common } from '@mini-harness/ui-slots/browser/common';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { displayRecords } from '@mini-harness/sessions/projection';
import type { SessionEntry } from '@mini-harness/sessions/log-api';
import { registerGallery, registerRecordImages } from '../src/browser/conversation/gallery.tsx';
import type {
  MessageImageLabels,
  MessageImageReference,
  RecordViewProps,
  MessageImageSource,
} from '../src/browser/history-api.tsx';
import { en } from '../src/browser/locale.ts';

declare global {
  interface Window {
    imageGallery: {
      reference(id: string): void;
      settle(id: string, fail?: boolean): void;
      requests(): readonly { id: string; aborted: boolean }[];
      opened(): readonly string[];
      removeMessageOverride(): void;
      removeTrajectoryOverride(): void;
      removeRecordProducer(): void;
      dispose(): Promise<boolean>;
    };
  }
}

async function start() {
  const ctx = new Context();
  await ctx.plugin(slotsPlugin);
  await ctx.plugin(componentsPlugin);
  const slots = ctx.miniSlots;
  const labels: Record<string, string> = { ...common, ...en };
  const locale = { revision: 0 };
  slots.installLocale({
    getSnapshot: () => locale,
    subscribe: () => () => {},
    bind: () => (key: string) => labels[key] ?? key,
    resolveText: (value) => (typeof value === 'string' ? value : value.en),
    formatError: String,
  });
  registerGallery(ctx);
  registerRecordImages(ctx);
  const Gallery = slots.factory('conversation.images.content');
  const url = URL.createObjectURL(
    new Blob(
      [
        '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160"><rect width="320" height="160" fill="blue"/></svg>',
      ],
      { type: 'image/svg+xml' },
    ),
  );
  const copy: MessageImageLabels = {
    image: 'Caller image',
    open: 'Open original',
    openNamed: (name) => 'Open ' + name,
    loading: 'Caller loading',
    loadFailed: 'Caller retry',
    lightbox: { dialog: 'Caller preview', close: 'Close caller preview' },
  };
  const changes = createNotifier(ctx.fiber.signal);
  let current: MessageImageReference = { id: 'first', name: 'first', width: 320, height: 160 };
  const source = { getSnapshot: () => current, subscribe: changes.subscribe };
  const requests: {
    id: string;
    signal: AbortSignal;
    resolve(url: string): void;
    reject(error: Error): void;
  }[] = [];
  function loadImage(reference: MessageImageReference, signal: AbortSignal) {
    return new Promise<string>((resolve, reject) =>
      requests.push({ id: reference.id, signal, resolve, reject }),
    );
  }
  const opened: string[] = [];
  const records = (['message', 'trajectory'] as const).map((context, index) => {
    const entry: SessionEntry = {
      type: 'plugin-record',
      namespace: 'image-fixture/' + context,
      data: { images: [{ preview: { url, name: context + ' record image' } }] },
      displays: [
        {
          owner: { pluginId: 'image-fixture', instanceId: 'image-fixture' },
          kind: context,
          title: context + ' image record',
          source: ['data', 'images'],
        },
      ],
      seq: index + 1,
      id: 'record-' + context,
      parentId: null,
      timestamp: new Date(0).toISOString(),
    };
    return displayRecords(entry)[0]!;
  });
  const RecordImages = slots.factory('conversation.record.images');
  const recordProducer = await ctx.plugin({
    inject: ['miniSlots'],
    apply(plugin: Context) {
      for (const context of ['message', 'trajectory'] as const)
        plugin.miniSlots.register(
          'conversation.record',
          function ImageRecord({ record }: RecordViewProps) {
            return (
              <RecordImages
                context={context}
                record={record}
                content={{
                  images: record.content as readonly Extract<MessageImageSource, { preview: object }>[],
                  align: 'start',
                  labels: copy,
                }}
              />
            );
          },
          { key: 'image-fixture:' + context, metadata: { placement: 'standalone' } },
        );
    },
  });
  const removeMessageOverride = slots.register(
    'conversation.chat.message.images',
    ({ record, scope }) => <p>{scope.sessionId + ':' + record.kind + ':override'}</p>,
    { priority: 10 },
  );
  const removeTrajectoryOverride = slots.register(
    'conversation.trajectory.images',
    ({ record, scope }) => <p>{scope.sessionId + ':' + record.kind + ':override'}</p>,
    { priority: 10 },
  );
  slots.register(
    'root',
    slots.bind(
      (_owner: Observable<SlotViewProps<'root'>>) => ({ hooks: { source } }),
      'conversation',
    )(function GalleryCaller({ useSource }) {
      const reference = useSource((value) => value);
      return (
        <>
          <section aria-label="Authorized reference">
            <Gallery images={[{ attachment: reference }]} loadImage={loadImage} align="start" labels={copy} />
          </section>
          <section aria-label="Borrowed preview">
            <Gallery
              images={[{ preview: { url, name: 'Preview URL', width: 320, height: 160 } }]}
              align="end"
              compact
              thumbnail
              labels={copy}
            />
          </section>
          {records.map((record) => (
            <section key={record.id} aria-label={record.kind + ' record'}>
              <Slot
                name="conversation.record"
                entryKey={'image-fixture:' + record.kind}
                scope={{ kind: 'session', sessionId: record.kind + '-session' }}
                owner={{ record, sessionId: record.kind + '-session' }}
                fallback={<p>{record.title}</p>}
              />
            </section>
          ))}
          <section aria-label="Owned preview action">
            <Gallery
              images={[{ preview: { url, name: 'Native route' } }]}
              align="start"
              labels={copy}
              openImage={(image) => {
                if ('preview' in image) opened.push(image.preview.name ?? '');
              }}
            />
          </section>
        </>
      );
    }),
    { children: { 'conversation.record': { kind: 'keyed', scope: 'session' } } },
  );
  window.imageGallery = {
    reference(id) {
      current = { ...current, id, name: id };
      changes.notify();
    },
    settle(id, fail) {
      const request = [...requests].reverse().find((entry) => entry.id === id);
      if (fail) request?.reject(new Error('Read refused'));
      else request?.resolve(url);
    },
    requests: () => requests.map(({ id, signal }) => ({ id, aborted: signal.aborted })),
    opened: () => opened,
    removeMessageOverride,
    removeTrajectoryOverride,
    removeRecordProducer: () => recordProducer.dispose(),
    async dispose() {
      await ctx.fiber.dispose();
      const retained = await fetch(url).then(
        (response) => response.ok,
        () => false,
      );
      URL.revokeObjectURL(url);
      return retained;
    },
  };
  ctx.emit('loader/settled');
}
void start();
