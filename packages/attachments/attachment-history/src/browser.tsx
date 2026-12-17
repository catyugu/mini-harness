import { previewSource } from '@mini-harness/file-preview/client';
import type { Context } from '@mini-harness/cordis';
import { bindAttachmentCard, cardLabels } from '@mini-harness/attachment-card/frontend/browser';
import { attachmentUrl, storedFiles } from '@mini-harness/attachment-references/shared';
import css from './style.module.css';
declare module '@mini-harness/ui-slots' {
  interface LocaleNamespaceMap {
    attachments: keyof typeof cardLabels.en;
  }
}

function setup(ctx: Context) {
  ctx.locale.register('attachments', cardLabels);
  ctx.on('conversation/summary', (parts) => storedFiles(parts)[0]?.name);
  const slots = ctx.miniSlots;
  const preview = previewSource(ctx);
  slots.inject('conversation.user-content', () =>
    slots.register(
      {
        name: 'conversation.user-content',
        id: 'attachment-history',
        locale: 'attachments',
        inject: () => ({ hooks: { preview } }),
      },
      ({ parts, scopeId: sessionId, signal, t, usePreview }) => {
        const files = storedFiles(parts);
        const workspace = ctx.miniSessions.find(sessionId)?.workspaceId ?? undefined;
        const provider = usePreview((value) => value);
        const card = bindAttachmentCard(t, provider, workspace);
        return files.length ? (
          <div className={css['message-attachments']!} role="group" aria-label={t('files')}>
            {files.map((file, index) =>
              card(
                { ...file, kind: 'remote', path: attachmentUrl(sessionId, file.id) },
                signal,
                file.id + ':' + index,
              ),
            )}
          </div>
        ) : null;
      },
    ),
  );
}

export default { inject: ['locale', 'miniSlots', 'miniSessions'], apply: setup };
