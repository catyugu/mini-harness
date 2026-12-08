import type { ViewAttachment } from '@mini-harness/conversation-execution/message';
import { imageMimeType } from '@mini-harness/input/attachment';
import { attachmentPlacement } from '@mini-harness/file-preview/browser/api';
import { Icon } from '@mini-harness/ui-components';

function sizeLabel(size: number) {
  if (size < 1024) return size + ' B';
  const unit = size < 1024 * 1024 ? 'KB' : 'MB';
  const value = size / (unit === 'KB' ? 1024 : 1024 * 1024);
  return Number(value.toFixed(value < 10 ? 1 : 0)) + ' ' + unit;
}

function attachmentCardLabel({ name, mimeType, size }: Pick<ViewAttachment, 'name' | 'mimeType' | 'size'>) {
  const pdf = mimeType === 'application/pdf' || /\.pdf$/i.test(name);
  const extension = name.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase();
  const detail = (pdf ? 'PDF' : (extension ?? 'FILE')) + (size === undefined ? '' : ' · ' + sizeLabel(size));
  return { pdf, detail };
}

export function FileAttachment({ file, open }: { file: ViewAttachment; open: (() => void) | undefined }) {
  const label = 'Preview ' + file.name;
  const popup = attachmentPlacement(file.name, file.mimeType) === 'dialog' ? 'dialog' : undefined;
  if (file.data && imageMimeType.test(file.mimeType)) {
    const image = <img alt={file.name} src={'data:' + file.mimeType + ';base64,' + file.data} />;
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
