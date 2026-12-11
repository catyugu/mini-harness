import { useEffect, useState } from 'react';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import type { Context } from 'mini-harness/cordis';
import { ModalDialog } from '@mini-harness/ui-components';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import type { FactoryViewProps, SlotProps, SlotViewProps } from '@mini-harness/ui-slots/browser/api';
import { imageMimeType } from '@mini-harness/input/attachment';
import type { StoredAttachment } from '@mini-harness/input/message';
import type { PreviewResource } from '@mini-harness/file-preview/preview';
import type {
  HistoryVisit,
  MessageImages,
  MessageImageLabels,
  MessageImageLoader,
  MessageImageSource,
} from '../history-api.tsx';
import { FileAttachment } from './attachment-view.tsx';

function fit(width: number | undefined, height: number | undefined) {
  if (!width || !height || width <= 0 || height <= 0) return;
  const natural = width / height;
  const ratio = Math.max(0.25, Math.min(4, natural));
  const box = ratio >= 1 ? { width: 240, height: 240 / ratio } : { width: 240 * ratio, height: 240 };
  const scale = Math.min(1, width / box.width, height / box.height);
  let objectPosition = 'center';
  if (natural < 0.25) objectPosition = 'center top';
  else if (natural > 4) objectPosition = 'left center';
  return { width: Math.round(box.width * scale), height: Math.round(box.height * scale), objectPosition };
}

function Image({
  image,
  loadImage,
  variant,
  labels,
  openImage,
  signal,
}: {
  image: MessageImageSource;
  loadImage: MessageImageLoader | undefined;
  variant: 'single' | 'tile' | 'thumbnail';
  labels: MessageImageLabels;
  openImage: ((image: MessageImageSource) => void) | undefined;
  signal: AbortSignal;
}) {
  const attachment = 'attachment' in image ? image.attachment : undefined;
  const preview = 'preview' in image ? image.preview : undefined;
  const [result, setResult] = useState<{ url: string | undefined; failed: boolean }>(() => ({
    url: attachment && loadImage?.peek?.(attachment),
    failed: false,
  }));
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!attachment) return;
    const lifetime = new AbortController();
    const request = AbortSignal.any([signal, lifetime.signal]);
    setResult({ url: loadImage?.peek?.(attachment), failed: false });
    void Promise.resolve()
      .then(() => {
        request.throwIfAborted();
        if (!loadImage) throw new Error('An image reference requires its authorized loader');
        return loadImage(attachment, request);
      })
      .then(
        (url) => {
          if (!request.aborted) setResult({ url, failed: false });
        },
        () => {
          if (!request.aborted) setResult({ url: undefined, failed: true });
        },
      );
    return () => lifetime.abort();
  }, [attachment, loadImage, attempt, signal]);
  const url = preview?.url ?? result.url;
  const name =
    ('label' in image ? image.label : undefined) ?? preview?.name ?? attachment?.name ?? labels.image;
  const dimensions = preview ?? attachment;
  const box = variant === 'single' ? fit(dimensions?.width, dimensions?.height) : undefined;
  let content = (
    <img
      src={url}
      alt={name}
      style={box && { objectPosition: box.objectPosition }}
      loading="lazy"
      onError={() => {
        setResult({ url: undefined, failed: true });
        setOpen(false);
      }}
    />
  );
  if (result.failed) content = <span>{labels.loadFailed}</span>;
  else if (url === undefined) content = <span>{labels.loading}</span>;
  return (
    <>
      <button
        type="button"
        className="message-image-trigger"
        data-variant={variant}
        style={box && { width: box.width, height: box.height }}
        title={result.failed ? labels.loadFailed : labels.open}
        aria-label={result.failed ? labels.loadFailed : labels.openNamed(name)}
        aria-busy={(url === undefined && !result.failed) || undefined}
        aria-haspopup="dialog"
        onClick={() => {
          if (signal.aborted) return;
          if (result.failed) {
            setResult({ url: undefined, failed: false });
            setAttempt(attempt + 1);
            return;
          }
          if (url === undefined) return;
          if (openImage) openImage(image);
          else setOpen(true);
        }}
      >
        {content}
      </button>
      {open && url !== undefined && (
        <ModalDialog
          title={labels.lightbox.dialog}
          closeLabel={labels.lightbox.close}
          close={() => setOpen(false)}
          className="message-image-dialog"
        >
          <img src={url} alt={name} />
        </ModalDialog>
      )}
    </>
  );
}

/** Reusable presentation; image authority and URL ownership remain with the caller. */
export function registerGallery(ctx: Context) {
  const { miniSlots: slots } = ctx;
  slots.registerFactory(
    'conversation.images.content',
    slots.bind(
      (_owner: Observable<FactoryViewProps<'conversation.images.content'>>) => ({}),
      'conversation',
    )(function Gallery({ images, loadImage, align, compact, thumbnail, labels, openImage, signal, t }) {
      if (!images.length) return null;
      const copy = labels ?? {
        image: t('image'),
        open: t('previewImage'),
        openNamed: (name: string) => t('previewFile', { name }),
        loading: t('loadingImage'),
        loadFailed: t('retryImage'),
        lightbox: { dialog: t('imagePreview'), close: t('close') },
      };
      let variant: 'single' | 'tile' | 'thumbnail' = 'single';
      if (compact || images.length > 1) variant = 'tile';
      if (thumbnail) variant = 'thumbnail';
      return (
        <div className="message-image-gallery" data-align={align}>
          {images.map((image, index) => (
            <Image
              key={
                ('attachment' in image
                  ? 'reference:' + image.attachment.id
                  : 'preview:' + image.preview.url) +
                ':' +
                index
              }
              image={image}
              loadImage={loadImage}
              variant={variant}
              labels={copy}
              openImage={openImage}
              signal={signal}
            />
          ))}
        </div>
      );
    }),
    { scope: 'root', slots: {} },
  );
}

export function registerMessageImages(ctx: Context) {
  registerGallery(ctx);
  registerRecordImages(ctx);
  const { miniSlots: slots, miniSessions: sessions } = ctx;
  const Images = slots.factory('conversation.images.content');
  const StoredFile = slots.bind(
    (
      owner: Observable<
        SlotViewProps<'session'> & {
          file: StoredAttachment;
          visit: HistoryVisit;
          compact: boolean;
          align: 'start' | 'end';
        }
      >,
      signal,
    ) => {
      const resource = (): PreviewResource => {
        const { file, visit } = owner.getSnapshot();
        return {
          kind: 'attachment',
          sessionId: visit.sessionId,
          id: file.id,
          name: file.name,
          mimeType: file.mimeType,
        };
      };
      return {
        Images,
        hooks: {
          target: {
            getSnapshot: () =>
              ctx.get('miniFilePreview')?.target(resource(), owner.getSnapshot().visit.workspaceId).kind,
            subscribe: (listener: () => void) =>
              ctx.on('internal/service', (name) => {
                if (name === 'miniFilePreview') listener();
              }),
          },
        },
        open: () => {
          if (!signal.aborted)
            ctx.get('miniFilePreview')?.open(resource(), owner.getSnapshot().visit.workspaceId);
        },
        loadImage: (async (reference, request) => {
          const { file, visit } = owner.getSnapshot();
          if (reference.id !== file.id) throw new Error('Image reference does not belong to this attachment');
          const data = await sessions
            .attachment(visit.sessionId, file.id, AbortSignal.any([signal, request]))
            .read();
          return 'data:' + file.mimeType + ';base64,' + data;
        }) satisfies MessageImageLoader,
      };
    },
    'conversation',
  )(function StoredAttachment({ file, compact, align, Images, useTarget, open, loadImage, t }) {
    const target = useTarget((value) => value);
    if (imageMimeType.test(file.mimeType))
      return (
        <Images
          images={[{ attachment: file }]}
          align={align}
          compact={compact}
          loadImage={loadImage}
          {...(target ? { openImage: open } : {})}
        />
      );
    return (
      <FileAttachment
        file={file}
        popup={target && target !== 'tab' ? 'dialog' : undefined}
        open={target ? open : undefined}
        t={t}
      />
    );
  });
  const NativeImages = slots.bind(
    (_owner: Observable<SlotViewProps<'session'> & MessageImages>) => ({
      StoredFile,
    }),
    'conversation',
  )(function NativeImages({ files, visit, StoredFile, t, scope, signal }) {
    if (!files.length) return null;
    return (
      <div className="message-attachments" role="group" aria-label={t('attachments')}>
        {files.map((file, index) => (
          <StoredFile
            key={file.id + ':' + index}
            file={file}
            visit={visit}
            compact={files.length > 1}
            align="end"
            scope={scope}
            signal={signal}
          />
        ))}
      </div>
    );
  });
  slots.register('conversation.chat.user.images', NativeImages, {});
}

/** Distinct record-backed positions for plugin message images and trajectory attachments/results. */
export function registerRecordImages(ctx: Context) {
  const slots = ctx.miniSlots;
  const Gallery = slots.factory('conversation.images.content');
  slots.registerFactory(
    'conversation.record.images',
    function RecordImages({ record, content, context }) {
      const owner = { record, content };
      return context === 'message' ? (
        <Slot name="conversation.chat.message.images" owner={owner} />
      ) : (
        <Slot name="conversation.trajectory.images" owner={owner} />
      );
    },
    {
      scope: 'session',
      slots: {},
      children: {
        'conversation.chat.message.images': { kind: 'single', scope: 'session' },
        'conversation.trajectory.images': { kind: 'single', scope: 'session' },
      },
    },
  );
  const RecordGallery = slots.bind(
    (_owner: Observable<SlotProps<'conversation.chat.message.images'>>) => ({ Gallery }),
    'conversation',
  )(function RecordGallery({ content, Gallery }) {
    return <Gallery {...content} />;
  });
  slots.register('conversation.chat.message.images', RecordGallery, {});
  slots.register('conversation.trajectory.images', RecordGallery, {});
}
