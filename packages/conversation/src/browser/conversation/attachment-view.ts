import type { PreviewResource } from '@mini-harness/file-preview/browser/api';
import type { ViewAttachment } from '@mini-harness/conversation-execution/message';
import type { Context } from 'mini-harness/cordis';
import { fileCard, imageMime } from './attachment-card.ts';

export function attachmentView(ctx: Context, file: ViewAttachment, resource?: PreviewResource) {
  const trigger = resource && ctx.bail('file-preview/trigger', resource);
  let node: HTMLElement;
  if (file.data && imageMime.test(file.mimeType)) {
    const image = document.createElement('img');
    image.alt = file.name;
    image.src = 'data:' + file.mimeType + ';base64,' + file.data;
    if (!trigger) return image;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'message-image-trigger';
    button.title = file.name;
    button.append(image);
    node = button;
  } else node = fileCard(file, Boolean(trigger));

  if (node instanceof HTMLButtonElement && trigger) {
    node.setAttribute('aria-label', 'Preview ' + file.name);
    if (trigger.placement === 'dialog') node.setAttribute('aria-haspopup', 'dialog');
    node.onclick = trigger.open;
  }
  return node;
}
