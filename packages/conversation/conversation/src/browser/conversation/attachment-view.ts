import { attachmentPlacement, type PreviewResource } from '@mini-harness/file-preview/browser/api';
import type { ViewAttachment } from '@mini-harness/conversation-execution/message';
import type { Context } from 'mini-harness/cordis';
import { fileCard } from './attachment-card.ts';
import { imageMimeType } from '@mini-harness/input/attachment';

export function attachmentView(
  ctx: Context,
  file: Pick<ViewAttachment, 'name' | 'mimeType' | 'size' | 'data'>,
  resource?: PreviewResource,
) {
  const preview = resource && ctx.get('miniFilePreview');
  let node: HTMLElement;
  if (file.data && imageMimeType.test(file.mimeType)) {
    const image = document.createElement('img');
    image.alt = file.name;
    image.src = 'data:' + file.mimeType + ';base64,' + file.data;
    if (!preview) return image;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'message-image-trigger';
    button.title = file.name;
    button.append(image);
    node = button;
  } else node = fileCard(file, Boolean(preview));

  if (node instanceof HTMLButtonElement && preview && resource) {
    const placement = attachmentPlacement(file.name, file.mimeType);
    node.setAttribute('aria-label', 'Preview ' + file.name);
    if (placement === 'dialog') node.setAttribute('aria-haspopup', 'dialog');
    node.onclick = () => ctx.get('miniFilePreview')?.open(resource, placement);
  }
  return node;
}
