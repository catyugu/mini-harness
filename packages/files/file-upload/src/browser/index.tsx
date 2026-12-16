import { useEffect, useRef, useState } from 'react';
import type { Context } from '@mini-harness/cordis';
import type { FilePreviewPort } from '@mini-harness/file-preview';
import type { PropsLocale } from '@mini-harness/ui-slots';
import { Button } from '@mini-harness/ui-primitives';
import { storedFiles } from '../index.ts';
import { createUploads, type DraftItem } from './uploads.ts';
import { FileAttachment } from './card.tsx';
import { en, zh } from './locale.ts';
import css from './style.module.css';

function setup(ctx: Context) {
  const composer = ctx.miniComposer;
  const slots = ctx.miniSlots;
  const uploads = createUploads(ctx);
  ctx.locale.register('file-upload', { en, zh });
  let picker: HTMLInputElement | null = null;
  const choose = () => {
    if (!composer.getSnapshot().awaitingAcceptance) picker?.click();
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
        id: 'file-upload',
        order: -10,
        locale: 'file-upload',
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
        id: 'file-upload',
        locale: 'file-upload',
        inject: () => ({
          hooks: { draft: composer, uploads: uploads.source, preview },
          add: uploads.add,
          transition: uploads.transition,
          inputRef: (node: HTMLInputElement | null) => {
            picker = node;
          },
        }),
      },
      function DraftFiles({ t, useDraft, useUploads, usePreview, add, transition, inputRef, signal }) {
        const preview = usePreview((value) => value);
        const draft = useDraft((value) => value);
        const items = useUploads((value) => value.get(draft.draftId));
        const input = useRef<HTMLInputElement>(null);
        const [dragging, setDragging] = useState(false);
        useEffect(() => {
          const node = input.current;
          const form = node?.form;
          if (!node || !form) return;
          inputRef(node);
          const lifetime = new AbortController();
          const options = { signal: AbortSignal.any([signal, lifetime.signal]) };
          const files = (data: DataTransfer | null) => [...(data?.files ?? [])];
          form.addEventListener(
            'dragover',
            (event) => {
              if (!event.dataTransfer?.types.includes('Files')) return;
              event.preventDefault();
              setDragging(true);
            },
            options,
          );
          form.addEventListener(
            'dragleave',
            (event) => {
              if (event.relatedTarget instanceof Node && form.contains(event.relatedTarget)) return;
              setDragging(false);
            },
            options,
          );
          form.addEventListener(
            'drop',
            (event) => {
              setDragging(false);
              const incoming = files(event.dataTransfer);
              if (!incoming.length) return;
              event.preventDefault();
              add(incoming);
            },
            options,
          );
          form.addEventListener(
            'paste',
            (event) => {
              const incoming = files(event.clipboardData);
              if (!incoming.length) return;
              event.preventDefault();
              event.stopPropagation();
              add(incoming);
            },
            { ...options, capture: true },
          );
          return () => {
            inputRef(null);
            lifetime.abort();
          };
        }, [signal, add, inputRef]);

        return (
          <>
            <input
              ref={input}
              type="file"
              name="attachments"
              hidden
              multiple
              onInput={({ currentTarget }) => {
                add([...(currentTarget.files ?? [])]);
                currentTarget.value = '';
              }}
            />
            {dragging && (
              <div className={css.drop!} role="status">
                {t('dropFiles')}
              </div>
            )}
            {Boolean(items?.length) && (
              <div id="attachments" className={css.attachments!} role="group" aria-label={t('files')}>
                {items?.map((item) => (
                  <DraftCard
                    key={item.key}
                    item={item}
                    draft={draft}
                    change={(action) => {
                      void transition(draft.draftId, item.key, action);
                    }}
                    preview={preview}
                    t={t}
                  />
                ))}
              </div>
            )}
          </>
        );
      },
    ),
  );
  slots.inject('conversation.user-content', () =>
    slots.register(
      {
        name: 'conversation.user-content',
        id: 'file-upload',
        locale: 'file-upload',
        inject: () => ({
          hooks: { preview },
          workspaceFor: (id: string) => ctx.miniSessions.find(id)?.workspaceId ?? undefined,
        }),
      },
      ({ parts, scopeId: sessionId, signal, workspaceFor, t, usePreview }) => {
        const preview = usePreview((value) => value);
        const files = storedFiles(parts);
        if (!files.length) return null;
        const workspaceId = workspaceFor(sessionId);
        return (
          <div className={css['message-attachments']!} role="group" aria-label={t('files')}>
            {files.map((file, index) => (
              <FileAttachment
                key={file.id + ':' + index}
                file={{ ...file, kind: 'attachment', sessionId }}
                workspace={workspaceId}
                preview={preview}
                signal={signal}
                t={t}
              />
            ))}
          </div>
        );
      },
    ),
  );
}

function DraftCard({
  item,
  draft,
  change,
  preview,
  t,
}: Pick<PropsLocale<'file-upload'>, 't'> & {
  item: DraftItem;
  draft: ReturnType<Context['miniComposer']['getSnapshot']>;
  change(action: 'cancel' | 'remove' | 'retry'): void;
  preview: FilePreviewPort | undefined;
}) {
  const { phase, file } = item;
  function nextAction() {
    if (phase.state === 'queued' || phase.state === 'sending') return 'cancel';
    if (file.kind === 'memory' && (phase.state === 'failed' || phase.state === 'cancelled')) return 'retry';
  }
  const action = nextAction();
  const details =
    phase.state === 'failed' || phase.state === 'removeFailed' ? String(phase.error) : undefined;
  const disabled = draft.awaitingAcceptance || phase.state === 'removing';
  return (
    <div className={css.entry!}>
      <div className={css['draft-file']!}>
        <FileAttachment
          file={file}
          workspace={draft.workspaceId ?? undefined}
          preview={preview}
          signal={item.lifetime.signal}
          t={t}
        />
        <Button
          className={css['remove-file']!}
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
          <span role="status" title={details}>
            {t(phase.state)}
          </span>
          {action && (
            <Button
              size="sm"
              disabled={disabled}
              aria-label={t(action === 'retry' ? 'retryFile' : 'cancelFile', { name: file.name })}
              onClick={() => change(action)}
            >
              {t(action)}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export default { inject: ['locale', 'miniSlots', 'miniComposer', 'miniSessions'], apply: setup };
