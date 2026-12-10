import type { StoredAttachment } from '@mini-harness/input/message';
import type { TranslateNS } from '@mini-harness/ui-slots/browser/api';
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
  t: TranslateNS<'conversation'>;
}) {
  const label = t('previewFile', { name: file.name });
  if (imageMimeType.test(file.mimeType)) {
    const contents = (
      <>
        <img
          alt={error ? t('loadFileFailed', { name: file.name }) : file.name}
          title={error}
          src={data ? 'data:' + file.mimeType + ';base64,' + data : undefined}
        />
        <span className="message-image-name">{file.name}</span>
      </>
    );
    return open ? (
      <button
        type="button"
        className="message-image"
        title={file.name}
        aria-label={label}
        aria-haspopup={popup}
        onClick={open}
      >
        {contents}
      </button>
    ) : (
      <span className="message-image">{contents}</span>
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
