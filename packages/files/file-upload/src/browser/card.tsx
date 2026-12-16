import css from './style.module.css';
import { useState, useEffect } from 'react';
import { api } from '@mini-harness/transport/client';
import { attachmentUrl } from '@mini-harness/attachments/shared';
import type { FilePreviewPort } from '@mini-harness/file-preview';
import type { UploadResource } from './uploads.ts';
import type { TranslateNS } from '@mini-harness/ui-slots';
import { imageMimeType } from '../index.ts';
import { FileTypeIcon, ImagePreview } from '@mini-harness/ui-primitives';

function sizeLabel(size: number) {
  if (size < 1024) return size + ' B';
  const unit = size < 1024 * 1024 ? 'KB' : 'MB';
  const value = size / (unit === 'KB' ? 1024 : 1024 * 1024);
  return Number(value.toFixed(value < 10 ? 1 : 0)) + ' ' + unit;
}

function attachmentCardLabel({ name, mimeType, size }: UploadResource, fileLabel: string) {
  const pdf = mimeType === 'application/pdf' || /\.pdf$/i.test(name);
  const extension = name.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase();
  return (pdf ? 'PDF' : (extension ?? fileLabel)) + ' · ' + sizeLabel(size);
}

type Props = {
  file: UploadResource;
  signal: AbortSignal;
  preview: FilePreviewPort | undefined;
  workspace: string | undefined;
  t: TranslateNS<'file-upload'>;
};

function Thumbnail({ file, signal, t }: Pick<Props, 'file' | 'signal' | 't'>) {
  const source = file.kind === 'memory' ? file.blob : attachmentUrl(file.sessionId, file.id);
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

export function FileAttachment({ file, signal, preview, workspace, t }: Props) {
  const image = imageMimeType.test(file.mimeType);
  const className = image ? css['message-image-card']! : css['file-card']!;
  const contents = image ? (
    <Thumbnail file={file} signal={signal} t={t} />
  ) : (
    <>
      <FileTypeIcon path={file.name} size={30} />
      <span className={css['file-card-meta']!}>
        <strong title={file.name}>{file.name}</strong>
        <small>{attachmentCardLabel(file, t('file'))}</small>
      </span>
    </>
  );
  if (!preview) return <div className={className}>{contents}</div>;
  return (
    <button
      type="button"
      className={className}
      title={image ? file.name : undefined}
      aria-label={t('previewFile', { name: file.name })}
      aria-haspopup={preview.target(file, workspace).kind === 'tab' ? undefined : 'dialog'}
      onClick={() => preview.open(file, workspace)}
    >
      {contents}
    </button>
  );
}
