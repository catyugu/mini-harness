import type { Context } from '@mini-harness/cordis';
import { Button } from '@mini-harness/ui-primitives';
import {
  createAttachmentDrafts,
  DraftFiles,
  AttachmentCards,
  en,
  zh,
} from '@mini-harness/attachments/browser';
import { contentKey, storedFiles } from '@mini-harness/attachments/shared';

function setup(ctx: Context) {
  const composer = ctx.miniComposer;
  const slots = ctx.miniSlots;
  const drafts = createAttachmentDrafts(ctx, (id) => {
    if (composer.getSnapshot().draftId === id) composer.refresh();
  });
  ctx.locale.register('attachments', { en, zh });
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
  ctx.on('conversation/summary', (parts) => storedFiles(parts)[0]?.name);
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
  const preview = {
    getSnapshot: () => ctx.get('miniFilePreview'),
    subscribe: (listener: () => void) =>
      ctx.on('internal/service', (name) => {
        if (name === 'miniFilePreview') listener();
      }),
  };
  slots.inject('conversation.composer', () =>
    slots.register(
      {
        name: 'conversation.composer',
        id: 'attachment-input',
        order: -10,
        locale: 'attachments',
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
        locale: 'attachments',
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
  slots.inject('conversation.user-content', () =>
    slots.register(
      {
        name: 'conversation.user-content',
        id: 'attachment-input',
        locale: 'attachments',
        inject: () => ({
          hooks: { preview },
          workspaceFor: (id: string) => ctx.miniSessions.find(id)?.workspaceId ?? undefined,
        }),
      },
      ({ parts, scopeId: sessionId, signal, workspaceFor, t, usePreview }) => (
        <AttachmentCards
          files={storedFiles(parts)}
          owner={sessionId}
          signal={signal}
          workspace={workspaceFor(sessionId)}
          t={t}
          preview={usePreview((value) => value)}
        />
      ),
    ),
  );
}

export default { inject: ['locale', 'miniSlots', 'miniComposer', 'miniSessions'], apply: setup };
