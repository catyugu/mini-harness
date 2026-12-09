import type { StoredAttachment } from '@mini-harness/input/message-types';
import { useEffect, useState } from 'react';
import { imageMimeType } from '@mini-harness/input/attachment';
import { Icon } from '@mini-harness/ui-components';

function sizeLabel(size: number) {
  if (size < 1024) return size + ' B';
  const unit = size < 1024 * 1024 ? 'KB' : 'MB';
  const value = size / (unit === 'KB' ? 1024 : 1024 * 1024);
  return Number(value.toFixed(value < 10 ? 1 : 0)) + ' ' + unit;
}

function attachmentCardLabel({ name, mimeType, size }: Pick<StoredAttachment, 'name' | 'mimeType' | 'size'>) {
  const pdf = mimeType === 'application/pdf' || /\.pdf$/i.test(name);
  const extension = name.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase();
  const detail = (pdf ? 'PDF' : (extension ?? 'FILE')) + ' · ' + sizeLabel(size);
  return { pdf, detail };
}

type AttachmentLabel = Pick<StoredAttachment, 'name' | 'mimeType' | 'size'>;

function AttachmentImage({
  file,
  readData,
  signal,
}: {
  file: AttachmentLabel;
  readData(signal: AbortSignal): string | Promise<string>;
  signal: AbortSignal;
}) {
  const [data, setData] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    const own = AbortSignal.any([signal, controller.signal]);
    void Promise.resolve()
      .then(() => readData(own))
      .then(
        (value) => {
          if (!own.aborted) setData(value);
        },
        (error) => {
          if (!own.aborted) setError(error instanceof Error ? error.message : String(error));
        },
      );
    return () => controller.abort();
  }, [readData, signal]);
  return (
    <img
      alt={error ? 'Could not load ' + file.name : file.name}
      title={error}
      src={data ? 'data:' + file.mimeType + ';base64,' + data : undefined}
    />
  );
}

export function FileAttachment({
  file,
  open,
  popup,
  readData,
  signal,
}: {
  file: AttachmentLabel;
  open: (() => void) | undefined;
  popup: 'dialog' | undefined;
  readData(signal: AbortSignal): string | Promise<string>;
  signal: AbortSignal;
}) {
  const label = 'Preview ' + file.name;
  if (imageMimeType.test(file.mimeType)) {
    const image = <AttachmentImage file={file} readData={readData} signal={signal} />;
    return open ? (
      <button
        type="button"
        className="message-image-trigger"
        title={file.name}
        aria-label={label}
        aria-haspopup={popup}
        onClick={open}
      >
        {image}
      </button>
    ) : (
      image
    );
  }
  const { pdf, detail } = attachmentCardLabel(file);
  const contents = (
    <>
      <span className={pdf ? 'file-card-icon pdf' : 'file-card-icon'} aria-hidden="true">
        {pdf ? 'PDF' : <Icon name="file" />}
      </span>
      <span className="file-card-meta">
        <strong title={file.name}>{file.name}</strong>
        <small>{detail}</small>
      </span>
    </>
  );
  return open ? (
    <button type="button" className="file-card" aria-label={label} aria-haspopup={popup} onClick={open}>
      {contents}
    </button>
  ) : (
    <div className="file-card">{contents}</div>
  );
}
