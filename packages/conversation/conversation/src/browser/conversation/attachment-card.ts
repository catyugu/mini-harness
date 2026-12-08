import type { ViewAttachment } from '@mini-harness/conversation-execution/message';
import { icon } from '@mini-harness/ui-components';

function sizeLabel(size: number) {
  if (size < 1024) return size + ' B';
  const unit = size < 1024 * 1024 ? 'KB' : 'MB';
  const value = size / (unit === 'KB' ? 1024 : 1024 * 1024);
  return Number(value.toFixed(value < 10 ? 1 : 0)) + ' ' + unit;
}

export function attachmentCardLabel({
  name,
  mimeType,
  size,
}: Pick<ViewAttachment, 'name' | 'mimeType' | 'size'>) {
  const pdf = mimeType === 'application/pdf' || /\.pdf$/i.test(name);
  const extension = name.match(/\.([a-z0-9]{1,10})$/i)?.[1].toUpperCase();
  const detail = (pdf ? 'PDF' : (extension ?? 'FILE')) + (size === undefined ? '' : ' · ' + sizeLabel(size));
  return { pdf, detail };
}

export function fileCard(file: Pick<ViewAttachment, 'name' | 'mimeType' | 'size'>, clickable = false) {
  const card = document.createElement(clickable ? 'button' : 'div');
  card.className = 'file-card';
  if (card instanceof HTMLButtonElement) card.type = 'button';
  const symbol = document.createElement('span');
  symbol.className = 'file-card-icon';
  const { pdf, detail } = attachmentCardLabel(file);
  if (pdf) {
    symbol.classList.add('pdf');
    symbol.textContent = 'PDF';
  } else symbol.append(icon('file'));
  symbol.setAttribute('aria-hidden', 'true');
  const meta = document.createElement('span');
  meta.className = 'file-card-meta';
  const name = document.createElement('strong');
  name.textContent = file.name;
  name.title = file.name;
  const detailNode = document.createElement('small');
  detailNode.textContent = detail;
  meta.append(name, detailNode);
  card.append(symbol, meta);
  return card;
}
