import { useEffect, useRef, useState } from 'react';
import type { Context } from '@mini-harness/cordis';
import type { PreviewResource } from '@mini-harness/file-preview';
import type { PropsLocale } from '@mini-harness/ui-slots';
import { api } from '@mini-harness/transport/client';
import { Button } from '@mini-harness/ui-primitives';
import { imageMimeType, storedFiles } from '../index.ts';
import { createUploads, type DraftItem } from './uploads.ts';
import { FileAttachment } from './card.tsx';
import { en, zh } from './locale.ts';
import css from './style.module.css';

function useThumbnail(blob: Blob | undefined) {
  const [value, set] = useState<{ file: Blob; url: string }>();
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    set({ file: blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return value?.file === blob ? value?.url : undefined;
}

function StoredCard({
  resource,
  workspace,
  signal,
  target,
  open,
  t,
}: Pick<PropsLocale<'file-upload'>, 't'> & {
  resource: Extract<PreviewResource, { kind: 'attachment' }> & { size: number };
  workspace: string | undefined;
  signal: AbortSignal;
  target(resource: PreviewResource, workspace?: string): string | undefined;
  open(resource: PreviewResource, workspace?: string): void;
}) {
  const { sessionId, id, mimeType } = resource;
  const [image, setImage] = useState<{ key: string; blob?: Blob; error?: string }>();
  const key = sessionId + ':' + id;
  useEffect(() => {
    if (!imageMimeType.test(mimeType)) return;
    const controller = new AbortController();
    const active = AbortSignal.any([controller.signal, signal]);
    void api('/sessions/' + encodeURIComponent(sessionId) + '/attachments/' + id, { signal: active })
      .then((response) => response.blob())
      .then(
        (blob) => {
          if (!active.aborted) setImage({ key, blob: blob.slice(0, blob.size, mimeType) });
        },
        (error: unknown) => {
          if (!active.aborted) setImage({ key, error: String(error) });
        },
      );
    return () => controller.abort();
  }, [id, key, mimeType, sessionId, signal]);
  const data = useThumbnail(image?.key === key ? image.blob : undefined);
  const kind = target(resource, workspace);
  return (
    <FileAttachment
      file={resource}
      data={data}
      error={image?.key === key ? image.error : undefined}
      popup={kind && kind !== 'tab' ? 'dialog' : undefined}
      open={kind ? () => open(resource, workspace) : undefined}
      t={t}
    />
  );
}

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
  const target = (resource: PreviewResource, workspace?: string) =>
    ctx.get('miniFilePreview')?.target(resource, workspace).kind;
  const open = (resource: PreviewResource, workspace?: string) =>
    ctx.get('miniFilePreview')?.open(resource, workspace);
  const preview = {
    getSnapshot: () => ctx.get('miniFilePreview'),
    subscribe: (listener: () => void) =>
      ctx.on('internal/service', (name) => {
        if (name === 'miniFilePreview') listener();
      }),
  };
  const effects = { target, open };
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
          ...effects,
        }),
      },
      function DraftFiles({
        t,
        useDraft,
        useUploads,
        usePreview,
        add,
        transition,
        inputRef,
        target,
        open,
        signal,
      }) {
        usePreview((value) => Boolean(value));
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
                    target={target}
                    open={open}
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
          ...effects,
          hooks: { preview },
          workspaceFor: (id: string) => ctx.miniSessions.find(id)?.workspaceId ?? undefined,
        }),
      },
      ({ parts, scopeId: sessionId, signal, target, open, workspaceFor, t, usePreview }) => {
        usePreview((value) => Boolean(value));
        const files = storedFiles(parts);
        if (!files.length) return null;
        const workspaceId = workspaceFor(sessionId);
        return (
          <div className={css['message-attachments']!} role="group" aria-label={t('files')}>
            {files.map((file, index) => (
              <StoredCard
                key={file.id + ':' + index}
                resource={{ ...file, kind: 'attachment', sessionId }}
                workspace={workspaceId}
                target={target}
                open={open}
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
  target,
  open,
  t,
}: Pick<PropsLocale<'file-upload'>, 't'> & {
  item: DraftItem;
  draft: ReturnType<Context['miniComposer']['getSnapshot']>;
  change(action: 'cancel' | 'remove' | 'retry'): void;
  target(resource: PreviewResource, workspace?: string): string | undefined;
  open(resource: PreviewResource, workspace?: string): void;
}) {
  const { phase, source } = item;
  const thumbnail = useThumbnail(source && imageMimeType.test(source.type) ? source : undefined);
  let resource: (Exclude<PreviewResource, { kind: 'workspace' }> & { size: number }) | undefined;
  if (source)
    resource = {
      kind: 'memory',
      key: item.key,
      name: source.name,
      mimeType: source.type,
      size: source.size,
      blob: source,
      signal: item.lifetime.signal,
    };
  else if (phase.state === 'ready' && draft.sessionId)
    resource = { kind: 'attachment', sessionId: draft.sessionId, ...phase.receipt.file };
  const file = resource ?? { name: item.name, mimeType: item.mimeType, size: item.size };
  const preview = resource && target(resource, draft.workspaceId ?? undefined);
  const waiting = phase.state === 'queued' || phase.state === 'sending';
  const retry = source && (phase.state === 'failed' || phase.state === 'cancelled');
  const details =
    phase.state === 'failed' || phase.state === 'removeFailed' ? String(phase.error) : undefined;
  const disabled = draft.awaitingAcceptance || phase.state === 'removing';
  return (
    <div className={css.entry!}>
      <div className={css['draft-file']!}>
        {resource?.kind === 'attachment' ? (
          <StoredCard
            resource={resource}
            workspace={draft.workspaceId ?? undefined}
            signal={item.lifetime.signal}
            target={target}
            open={open}
            t={t}
          />
        ) : (
          <FileAttachment
            file={file}
            data={thumbnail}
            popup={preview && preview !== 'tab' ? 'dialog' : undefined}
            open={resource && preview ? () => open(resource, draft.workspaceId ?? undefined) : undefined}
            t={t}
          />
        )}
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
          {waiting && (
            <Button
              size="sm"
              disabled={disabled}
              aria-label={t('cancelFile', { name: file.name })}
              onClick={() => change('cancel')}
            >
              {t('cancel')}
            </Button>
          )}
          {retry && (
            <Button
              size="sm"
              disabled={disabled}
              aria-label={t('retryFile', { name: file.name })}
              onClick={() => change('retry')}
            >
              {t('retry')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export default { inject: ['locale', 'miniSlots', 'miniComposer', 'miniSessions'], apply: setup };
