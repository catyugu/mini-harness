import css from './style.module.css';
import type { ReactNode } from 'react';
import type { StoredFile } from '../index.ts';
import type { TranslateNS } from '@mini-harness/ui-slots';
import { imageMimeType } from '../index.ts';
import { FileTypeIcon, ImagePreview } from '@mini-harness/ui-primitives';

function sizeLabel(size: number) {
  if (size < 1024) return size + ' B';
  const unit = size < 1024 * 1024 ? 'KB' : 'MB';
  const value = size / (unit === 'KB' ? 1024 : 1024 * 1024);
  return Number(value.toFixed(value < 10 ? 1 : 0)) + ' ' + unit;
}

type AttachmentLabel = Pick<StoredFile, 'name' | 'mimeType' | 'size'>;

function attachmentCardLabel({ name, mimeType, size }: AttachmentLabel, fileLabel: string) {
  const pdf = mimeType === 'application/pdf' || /\.pdf$/i.test(name);
  const extension = name.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase();
  return (pdf ? 'PDF' : (extension ?? fileLabel)) + ' · ' + sizeLabel(size);
}

export function FileAttachment({
  file,
  open,
  popup,
  data,
  error,
  t,
}: {
  file: AttachmentLabel;
  open: (() => void) | undefined;
  popup: 'dialog' | undefined;
  data?: string | undefined;
  error?: string | undefined;
  t: TranslateNS<'file-upload'>;
}) {
  const label = t('previewFile', { name: file.name });
  if (imageMimeType.test(file.mimeType)) {
    let image: ReactNode;
    if (data) {
      image = (
        <ImagePreview
          className={css['message-image']!}
          src={data}
          alt={file.name}
          loadingLabel={t('loading')}
          failedLabel={t('loadFileFailed', { name: file.name })}
        />
      );
    } else {
      let message = t('loading');
      if (error) message = t('loadFileFailed', { name: file.name });
      image = (
        <span role="status" title={error}>
          {message}
        </span>
      );
    }
    return open ? (
      <button
        type="button"
        className={css['message-image-card']!}
        title={file.name}
        aria-label={label}
        aria-haspopup={popup}
        onClick={open}
      >
        {image}
      </button>
    ) : (
      <div className={css['message-image-card']!}>{image}</div>
    );
  }
  const detail = attachmentCardLabel(file, t('file'));
  const contents = (
    <>
      <FileTypeIcon path={file.name} size={30} />
      <span className={css['file-card-meta']!}>
        <strong title={file.name}>{file.name}</strong>
        <small>{detail}</small>
      </span>
    </>
  );
  return open ? (
    <button
      type="button"
      className={css['file-card']!}
      aria-label={label}
      aria-haspopup={popup}
      onClick={open}
    >
      {contents}
    </button>
  ) : (
    <div className={css['file-card']!}>{contents}</div>
  );
}
