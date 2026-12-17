import type { Context } from '@mini-harness/cordis';
import { Button } from '@mini-harness/ui-primitives';
import { createAttachmentDrafts } from './drafts.ts';
import { DraftFiles } from './index.tsx';
import { previewSource } from './card.tsx';
import { en, zh } from './locale.ts';
import { contentKey, storedFiles } from '../shared.ts';

function setup(ctx: Context) {
  const composer = ctx.miniComposer;
  const slots = ctx.miniSlots;
  const drafts = createAttachmentDrafts(ctx, (id) => {
    if (composer.getSnapshot().draftId === id) composer.refresh();
  });
  ctx.locale.register('attachment-input', { en, zh });
  ctx.on('composer/has-input', (id) => drafts.hasInput(id) || undefined);
  ctx.on('composer/blocked', (id) => drafts.blocked(id) || undefined);
  ctx.on('composer/submit', async (id, references) => {
    const reference = await drafts.reference(id);
    if (reference) references.set(contentKey, reference);
  });
  ctx.on('composer/edit', async (id, { sessionId, message }, pending, signal) => {
    if (!storedFiles(message.parts).length) return;
    const session = ctx.miniSessions.find(sessionId);
    if (!session) throw new Error('Conversation not found');
    await drafts.hydrate(
      id,
      { workspaceId: session.workspaceId, sessionId, sourceEntryId: message.id },
      signal,
    );
    pending.delete(contentKey);
  });
  ctx.on('composer/closed', drafts.close);
  let picker: HTMLInputElement | null = null;
  const inputRef = (node: HTMLInputElement | null) => {
    picker = node;
  };
  const choose = () => {
    if (!composer.getSnapshot().awaitingAcceptance) picker?.click();
  };
  const add = (files: File[]) => {
    const { draftId, workspaceId, sessionId, revision, awaitingAcceptance } = composer.getSnapshot();
    if (awaitingAcceptance || (!workspaceId && !sessionId)) return;
    drafts.add(
      draftId,
      {
        workspaceId,
        ...(sessionId ? { sessionId } : {}),
        ...(revision ? { sourceEntryId: revision.sourceEntryId } : {}),
      },
      files,
    );
  };
  composer.command({
    name: 'file',
    aliases: ['attach', 'upload'],
    group: { en: 'Add', zh: '添加' },
    description: { en: en.attachFiles, zh: zh.attachFiles },
    run: choose,
  });
  const preview = previewSource(ctx);
  slots.inject('conversation.composer', () =>
    slots.register(
      {
        name: 'conversation.composer',
        id: 'attachment-input',
        order: -10,
        locale: 'attachment-input',
        inject: () => ({ hooks: { draft: composer }, choose }),
      },
      ({ t, useDraft, choose }) => {
        const disabled = useDraft(
          (draft) => draft.awaitingAcceptance || (!draft.sessionId && !draft.workspaceId),
        );
        return <Button icon="attach" disabled={disabled} label={t('attachFiles')} onClick={choose} />;
      },
    ),
  );
  slots.inject('conversation.composer-body', () =>
    slots.register(
      {
        name: 'conversation.composer-body',
        id: 'attachment-input',
        locale: 'attachment-input',
        inject: () => ({
          hooks: { draft: composer, attachments: drafts.source, preview },
          add,
          inputRef,
          transition: (id: string, key: string, action: Parameters<typeof drafts.transition>[2]) => {
            if (!composer.getSnapshot().awaitingAcceptance) void drafts.transition(id, key, action);
          },
        }),
      },
      ({ t, useDraft, useAttachments, usePreview, add, transition, inputRef, signal }) => {
        const { draftId, workspaceId, awaitingAcceptance } = useDraft((value) => value);
        const items = useAttachments((value) => value.get(draftId));
        return (
          <DraftFiles
            signal={signal}
            t={t}
            items={items}
            workspace={workspaceId ?? undefined}
            locked={awaitingAcceptance}
            preview={usePreview((value) => value)}
            inputRef={inputRef}
            add={add}
            transition={(key, action) => transition(draftId, key, action)}
          />
        );
      },
    ),
  );
}

export default { inject: ['locale', 'miniSlots', 'miniComposer', 'miniSessions'], apply: setup };
