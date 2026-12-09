import { attachmentPlacement, type PreviewResource } from '@mini-harness/file-preview/browser/api';
import type { StoredAttachment } from '@mini-harness/input/message';
import type { Context } from 'mini-harness/cordis';
import { fileCard } from './attachment-card.ts';
import { imageMimeType } from '@mini-harness/input/attachment';

export function attachmentView(
  ctx: Context,
  file: Pick<StoredAttachment, 'name' | 'mimeType' | 'size'>,
  resource: PreviewResource,
  owner: string | undefined,
  readData: () => string | Promise<string>,
) {
  const preview = ctx.get('miniFilePreview');
  let node: HTMLElement;
  if (imageMimeType.test(file.mimeType)) {
    const image = document.createElement('img');
    image.alt = file.name;
    void Promise.resolve(readData()).then(
      (data) => {
        image.src = 'data:' + file.mimeType + ';base64,' + data;
      },
      (error) => {
        image.alt = 'Could not load ' + file.name;
        image.title = error instanceof Error ? error.message : String(error);
      },
    );
    if (!preview) return image;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'message-image-trigger';
    button.title = file.name;
    button.append(image);
    node = button;
  } else node = fileCard(file, Boolean(preview));

  if (node instanceof HTMLButtonElement && preview) {
    const placement = attachmentPlacement(file.name, file.mimeType);
    node.setAttribute('aria-label', 'Preview ' + file.name);
    if (placement === 'dialog' || !owner) node.setAttribute('aria-haspopup', 'dialog');
    node.onclick = () => ctx.get('miniFilePreview')?.open(resource, placement, owner);
  }
  return node;
}
