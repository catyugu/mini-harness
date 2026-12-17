import { previewSource } from '@mini-harness/file-preview/client';
import { useCallback, useState, useSyncExternalStore } from 'react';
import type { Context } from '@mini-harness/cordis';
import { Button } from '@mini-harness/ui-primitives';
import { createAttachmentDrafts } from './drafts.ts';
import { bindAttachmentCard } from '@mini-harness/attachment-card/frontend/browser';
import css from './style.module.css';
import { en, zh } from './locale.ts';
import { contentKey, storedFiles } from '@mini-harness/attachment-references/shared';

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
        inject: () => ({ hooks: { draft: composer } }),
      },
      ({ t, useDraft }) => {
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
        inject: () => ({ hooks: { draft: composer, preview } }),
      },
      function AttachmentInput({ t, useDraft, usePreview, signal }) {
        const { draftId, workspaceId, awaitingAcceptance } = useDraft((draft) => draft);
        const items = useSyncExternalStore(drafts.subscribe, () => drafts.items(draftId));
        const provider = usePreview((value) => value);
        const card = bindAttachmentCard(t, provider, workspaceId ?? undefined);
        const [dragging, setDragging] = useState(false);

        const bindPicker = useCallback(
          (node: HTMLInputElement | null) => {
            if (!node?.form) return;
            picker = node;
            const form = node.form;
            const lifetime = new AbortController();
            const options = { signal: AbortSignal.any([signal, lifetime.signal]) };
            function receive(event: DragEvent | ClipboardEvent) {
              const dropped = event instanceof DragEvent;
              if (dropped) setDragging(false);
              const incoming = dropped ? event.dataTransfer : event.clipboardData;
              if (!incoming?.files.length) return;
              event.preventDefault();
              if (!dropped) event.stopPropagation();
              add([...incoming.files]);
            }
            form.addEventListener('drop', receive, options);
            form.addEventListener('paste', receive, { ...options, capture: true });
            function drag(event: DragEvent) {
              if (event.type === 'dragleave') {
                if (!(event.relatedTarget instanceof Node && form.contains(event.relatedTarget)))
                  setDragging(false);
              } else if (event.dataTransfer?.types.includes('Files')) {
                event.preventDefault();
                setDragging(true);
              }
            }
            form.addEventListener('dragover', drag, options);
            form.addEventListener('dragleave', drag, options);
            return () => {
              if (picker === node) picker = null;
              lifetime.abort();
            };
          },
          [signal],
        );

        return (
          <>
            <input
              ref={bindPicker}
              type="file"
              name="attachments"
              hidden
              multiple
              onInput={({ currentTarget }) => {
                if (currentTarget.files) add([...currentTarget.files]);
                currentTarget.value = '';
              }}
            />
            {dragging && (
              <div className={css.drop!} role="status">
                {t('dropFiles')}
              </div>
            )}
            {items.length ? (
              <div id="attachments" className={css.attachments!} role="group" aria-label={t('files')}>
                {items.map(({ key, phase, file, lifetime }) => {
                  const receiving = phase.state === 'queued' || phase.state === 'sending';
                  const retryable =
                    file.kind === 'memory' && (phase.state === 'failed' || phase.state === 'cancelled');
                  const action = receiving ? 'cancel' : retryable ? 'retry' : undefined;
                  const disabled = awaitingAcceptance || phase.state === 'removing';
                  function change(action: Parameters<typeof drafts.transition>[2]) {
                    if (!composer.getSnapshot().awaitingAcceptance)
                      void drafts.transition(draftId, key, action);
                  }
                  return (
                    <div className={css.entry!} key={key}>
                      <div className={css['draft-file']!}>
                        {card(file, lifetime.signal)}
                        <Button
                          className={css['remove-file']!}
                          variant="toolbar"
                          size="sm"
                          icon="close"
                          disabled={disabled}
                          label={t('removeFile', { name: file.name })}
                          onClick={() => change('remove')}
                        />
                      </div>
                      {phase.state !== 'ready' && (
                        <div className={css.actions!}>
                          {phase.state === 'sending' && (
                            <progress
                              aria-label={t('progress', { name: file.name })}
                              value={phase.sent}
                              max={Math.max(file.size, 1)}
                            />
                          )}
                          <span role="status" title={'error' in phase ? String(phase.error) : undefined}>
                            {t(phase.state)}
                          </span>
                          {action && (
                            <Button
                              size="sm"
                              disabled={disabled}
                              aria-label={t(action === 'retry' ? 'retryFile' : 'cancelFile', {
                                name: file.name,
                              })}
                              onClick={() => change(action)}
                            >
                              {t(action)}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : null}
          </>
        );
      },
    ),
  );
}

export default { inject: ['locale', 'miniSlots', 'miniComposer', 'miniSessions'], apply: setup };
