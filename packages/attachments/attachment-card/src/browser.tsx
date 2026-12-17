import { imageMimeType } from '@mini-harness/image-format';
import css from './style.module.css';
import { useState, useEffect } from 'react';
import { api } from '@mini-harness/transport/client';
import type { FilePreviewPort } from '@mini-harness/file-preview/client';
import type { PreviewResource } from '@mini-harness/file-preview/client';
import type { Translate } from '@mini-harness/ui-slots';
import type { Context } from '@mini-harness/cordis';
import { FileTypeIcon, ImagePreview } from '@mini-harness/ui-primitives';

function sizeLabel(size: number) {
  if (size < 1024) return size + ' B';
  const unit = size < 1024 * 1024 ? 'KB' : 'MB';
  const value = size / (unit === 'KB' ? 1024 : 1024 * 1024);
  return Number(value.toFixed(value < 10 ? 1 : 0)) + ' ' + unit;
}

function attachmentCardLabel({ name, mimeType, size }: AttachmentCardFile, fileLabel: string) {
  const pdf = mimeType === 'application/pdf';
  const extension = name.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase();
  return (pdf ? 'PDF' : (extension ?? fileLabel)) + ' · ' + sizeLabel(size);
}

function Thumbnail({
  file,
  signal,
  t,
}: {
  file: AttachmentCardFile;
  signal: AbortSignal;
  t: Translate<keyof typeof cardLabels.en>;
}) {
  const source = file.kind === 'memory' ? file.blob : file.path;
  const { mimeType, name } = file;
  const [image, setImage] = useState<{ source: string | Blob; url?: string; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    const active = AbortSignal.any([controller.signal, signal]);
    let url: string | undefined;
    async function load() {
      const blob = typeof source === 'string' ? await (await api(source, { signal: active })).blob() : source;
      if (active.aborted) return;
      url = URL.createObjectURL(blob.slice(0, blob.size, mimeType));
      setImage({ source, url });
    }
    void load().catch((error) => {
      if (!active.aborted) setImage({ source, error: String(error) });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [source, mimeType, signal]);
  const current = image?.source === source ? image : undefined;
  const failed = t('loadFileFailed', { name });
  if (!current?.url)
    return (
      <span role="status" title={current?.error}>
        {current?.error ? failed : t('loading')}
      </span>
    );
  return (
    <ImagePreview
      className={css['message-image']!}
      src={current.url}
      alt={name}
      loadingLabel={t('loading')}
      failedLabel={failed}
    />
  );
}

export function bindAttachmentCard(
  t: Translate<keyof typeof cardLabels.en>,
  preview: FilePreviewPort | undefined,
  workspace: string | undefined,
) {
  return (file: AttachmentCardFile, signal: AbortSignal, key?: string) => {
    const image = imageMimeType.test(file.mimeType);
    const className = image ? css['message-image-card']! : css['file-card']!;
    const Element = preview ? 'button' : 'div';
    const action = preview && {
      type: 'button' as const,
      title: image ? file.name : undefined,
      'aria-label': t('previewFile', { name: file.name }),
      'aria-haspopup': preview.target(file, workspace).kind === 'tab' ? undefined : ('dialog' as const),
      onClick: () => preview.open(file, workspace),
    };
    return (
      <Element key={key} className={className} {...action}>
        {image ? (
          <Thumbnail file={file} signal={signal} t={t} />
        ) : (
          <>
            <FileTypeIcon path={file.name} size={30} />
            <span className={css['file-card-meta']!}>
              <strong title={file.name}>{file.name}</strong>
              <small>{attachmentCardLabel(file, t('file'))}</small>
            </span>
          </>
        )}
      </Element>
    );
  };
}

export function previewSource(ctx: Context) {
  return {
    getSnapshot: () => ctx.get('miniFilePreview'),
    subscribe: (listener: () => void) =>
      ctx.on('internal/service', (name) => {
        if (name === 'miniFilePreview') listener();
      }),
  };
}

export type AttachmentCardFile = { size: number } & (
  | Extract<PreviewResource, { kind: 'remote' }>
  | (Extract<PreviewResource, { kind: 'memory' }> & { blob: File })
);

export const cardLabels = {
  en: {
    files: 'Attachments',
    file: 'FILE',
    previewFile: 'Preview {name}',
    loading: 'Loading file',
    loadFileFailed: 'Could not load {name}',
  },
  zh: {
    files: '附件',
    file: '文件',
    previewFile: '预览 {name}',
    loading: '正在加载文件',
    loadFileFailed: '无法加载 {name}',
  },
};
