import { useEffect, useRef, useState } from 'react';
import type { FilePreviewPort } from '@mini-harness/file-preview';
import type { PropsLocale } from '@mini-harness/ui-slots';
import { Button } from '@mini-harness/ui-primitives';
import type { StoredFile } from '../shared.ts';
import type { DraftItem } from './drafts.ts';
import { FileAttachment } from './card.tsx';
import css from './style.module.css';

export { createAttachmentDrafts } from './drafts.ts';
export { en, zh } from './locale.ts';

type Action = 'cancel' | 'remove' | 'retry';

interface DraftProps extends Pick<PropsLocale<'attachments'>, 't'> {
  items: readonly DraftItem[] | undefined;
  locked: boolean;
  workspace: string | undefined;
  preview: FilePreviewPort | undefined;
  add(files: File[]): void;
  transition(key: string, action: Action): void;
  inputRef(node: HTMLInputElement | null): void;
  signal: AbortSignal;
}

export function DraftFiles({
  t,
  items,
  locked,
  workspace,
  preview,
  add,
  transition,
  inputRef,
  signal,
}: DraftProps) {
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
              workspace={workspace}
              locked={locked}
              change={(action) => {
                transition(item.key, action);
              }}
              preview={preview}
              t={t}
            />
          ))}
        </div>
      )}
    </>
  );
}

export function AttachmentCards({
  files,
  owner,
  workspace,
  signal,
  preview,
  t,
}: Pick<DraftProps, 'workspace' | 'signal' | 'preview' | 't'> & {
  files: readonly StoredFile[];
  owner: string;
}) {
  if (!files.length) return null;
  return (
    <div className={css['message-attachments']!} role="group" aria-label={t('files')}>
      {files.map((file, index) => (
        <FileAttachment
          key={file.id + ':' + index}
          file={{ ...file, kind: 'attachment', sessionId: owner }}
          workspace={workspace}
          preview={preview}
          signal={signal}
          t={t}
        />
      ))}
    </div>
  );
}

function DraftCard({
  item,
  workspace,
  locked,
  change,
  preview,
  t,
}: Pick<PropsLocale<'attachments'>, 't'> & {
  item: DraftItem;
  workspace: string | undefined;
  locked: boolean;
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
  const disabled = locked || phase.state === 'removing';
  return (
    <div className={css.entry!}>
      <div className={css['draft-file']!}>
        <FileAttachment
          file={file}
          workspace={workspace}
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
