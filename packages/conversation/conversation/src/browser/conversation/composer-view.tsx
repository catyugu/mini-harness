import css from '../style.module.css';
import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  FileTypeIcon,
  Icon,
  Button,
  MenuSurface,
  MenuGroup,
  MenuItemButton,
} from '@mini-harness/ui-primitives';
import type {
  SlotViewProps,
  TranslateNS,
  PropsLocale,
  InjectFace,
  PropsRenderSlots,
} from '@mini-harness/ui-slots';
import type { Context } from '@mini-harness/cordis';
import { createComposer, emptySuggestions, type Suggestions } from './composer.ts';
import { decodedSize } from '@mini-harness/input';
import type { PreviewResource } from '@mini-harness/file-preview';
import type { DraftAttachment } from '../client.ts';
import { FileAttachment } from './attachment-view.tsx';
import { hasPluginTask } from './composer-model.ts';

function SuggestionList({
  state: { entries, selected, emptyText, error },
  host,
  highlight,
  t,
  text,
  formatError,
}: {
  state: Suggestions;
  host: RefObject<HTMLDivElement | null>;
  highlight(index: number): void;
  t: TranslateNS<'conversation'>;
  text: PropsLocale<'conversation'>['text'];
  formatError: PropsLocale<'conversation'>['formatError'];
}) {
  const notice = error === undefined ? emptyText : formatError(error);
  const groups = new Map<string, ReactNode[]>();
  entries.forEach((entry, index) => {
    const group = entry.group ? text(entry.group) : '';
    const label = group ? entry.label.replace(/^\/(?:[\w-]+:)*/, '') : entry.label;
    const description = entry.description ? text(entry.description) : '';
    const action = entry.expanded ? t('collapseFolder') : t('expandFolder');
    const items = groups.get(group) ?? [];
    items.push(
      <MenuItemButton
        key={index}
        id={'input-option-' + index}
        className={entry.icon ? css['reference-option']! : undefined}
        role="option"
        aria-selected={index === selected}
        data-highlighted={index === selected || undefined}
        aria-label={
          entry.expanded !== undefined
            ? entry.label + action
            : label !== entry.label
              ? entry.label + (description ? ' ' + description : '')
              : undefined
        }
        style={
          entry.icon ? ({ '--file-depth': Math.min(entry.depth ?? 0, 8) } as CSSProperties) : undefined
        }
        onMouseDown={(event) => event.preventDefault()}
        onPointerMove={() => highlight(index)}
        onClick={() => entry.run()}
      >
        {entry.expanded !== undefined && (
          <Icon
            name="chevron"
            className={
              entry.expanded ? `${css['folder-chevron']!} ${css.expanded!}` : css['folder-chevron']!
            }
          />
        )}
        {entry.icon && <FileTypeIcon path={entry.label} kind={entry.icon} size={15} />}
        <strong title={entry.label}>{label}</strong>
        {description && <small className={css['suggestion-description']!}>{description}</small>}
      </MenuItemButton>,
    );
    groups.set(group, items);
  });
  return (
    <MenuSurface
      id="suggestions"
      className={css.suggestions!}
      role="listbox"
      aria-label={t('inputSuggestions')}
      ref={host}
      hidden={!entries.length && !notice}
    >
      {[...groups].map(([label, items]) =>
        label ? (
          <MenuGroup key={label} label={label}>
            {items}
          </MenuGroup>
        ) : (
          <Fragment key={label}>{items}</Fragment>
        ),
      )}
      {!entries.length && notice && (
        <p className={css['suggestions-empty']!} role="status">
          {notice}
        </p>
      )}
    </MenuSurface>
  );
}

export function registerComposer(ctx: Context) {
  const { miniComposer: model, miniSelection: selection } = ctx;
  const current = ctx.miniSessions.current;
  const previewChanged = (listener: () => void) =>
    ctx.on('internal/service', (name) => {
      if (name === 'miniFilePreview') listener();
    });
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);

  const slots = ctx.miniSlots;
  const input = { current: null as HTMLInputElement | null };
  const openAttachments = () => input.current?.click();
  slots.inject('conversation.composer', () =>
    slots.register(
      {
        name: 'conversation.composer',
        id: 'attachments',
        order: -10,
        inject: () => ({ openAttachments }),
        locale: 'conversation',
      },
      ({ openAttachments, t }) => <Button icon="attach" label={t('attachFiles')} onClick={openAttachments} />,
    ),
  );
  slots.inject('conversation.composer-submit', () =>
    slots.register(
      { name: 'conversation.composer-submit', key: 'send' },
      function SendButton({ disabled, label }) {
        return (
          <Button id="send" icon="send" label={label} type="submit" variant="primary" disabled={disabled} />
        );
      },
    ),
  );

  model.command({
    name: 'file',
    aliases: ['attach', 'upload'],
    group: { en: 'Add', zh: '添加' },
    description: { en: 'Upload files from your device', zh: '从设备上传文件' },
    run: openAttachments,
  });
  const resource = (file: DraftAttachment, signal: AbortSignal): PreviewResource => ({
    ...file,
    kind: 'memory',
    key: file.key,
    size: decodedSize(file.data),
    signal,
  });
  return {
    hooks: {
      draft: model,
      session: current,
      selection,
      preview: {
        getSnapshot: () => Boolean(ctx.get('miniFilePreview')),
        subscribe: previewChanged,
      },
    },
    attachmentTarget: (file: DraftAttachment, signal: AbortSignal) =>
      ctx.get('miniFilePreview')?.target(resource(file, signal), selection.selectedWorkspace).kind,
    openAttachment: (file: DraftAttachment, signal: AbortSignal) => {
      if (!signal.aborted)
        ctx.get('miniFilePreview')?.open(resource(file, signal), selection.selectedWorkspace);
    },
    removeAttachment: (index: number) => model.removeAttachment(index),
    input,
    mountEditor: (
      nodes: Parameters<typeof createComposer>[1],
      update: Parameters<typeof createComposer>[2],
      signal: AbortSignal,
    ) => createComposer(ctx, nodes, update, signal),
    send: () => model.send(),
    addFiles: (files: File[]) => model.addFiles(files),
    cancelEdit: () => model.cancelEdit(),
    cancelTask: (taskId: string, signal: AbortSignal) => {
      const visit = current.signal;
      void current
        .current()
        ?.cancel(taskId)
        .catch((error) => {
          if (!signal.aborted && !visit.aborted) report(error);
        });
    },
    report,
    visit: () => ctx.miniSessions.current.signal,
  };
}

type ComposerProps = SlotViewProps &
  InjectFace<ReturnType<typeof registerComposer>> &
  PropsLocale<'conversation'> &
  PropsRenderSlots<
    | 'conversation.composer-policy'
    | 'conversation.composer'
    | 'conversation.composer-primary'
    | 'conversation.composer-submit'
  >;

export function Composer({
  signal,
  useDraft,
  useSession,
  useSelection,
  usePreview,
  attachmentTarget,
  openAttachment,
  removeAttachment,
  renderSlot,
  input,
  mountEditor,
  send,
  addFiles,
  cancelEdit,
  cancelTask,
  report,
  visit,
  t,
  text,
  formatError,
}: ComposerProps) {
  usePreview((value) => value);
  const draft = useDraft((value) => value);
  const { attachments, revision } = draft;
  useSelection((value) => value);
  const run = useSession((value) => value);
  const task = run?.data?.summary.task;
  const showStop = Boolean(task && (hasPluginTask(run?.data) || !draft.hasInput));
  const disabled =
    !draft.hasInput ||
    draft.loading ||
    draft.awaitingAcceptance ||
    Boolean(run && !run.data) ||
    Boolean(run?.operation) ||
    Boolean(revision && !run?.data?.timeline.some(({ id }) => id === revision.sourceEntryId));
  const form = useRef<HTMLFormElement>(null);
  const suggestions = useRef<HTMLDivElement>(null);
  const [suggestionState, setSuggestions] = useState(emptySuggestions);
  const editorHost = useRef<HTMLDivElement>(null);
  const controller = useRef<ReturnType<typeof createComposer>>(null);
  const [dragging, setDragging] = useState(false);

  useLayoutEffect(() => {
    const lifetime = new AbortController();
    const own = AbortSignal.any([signal, lifetime.signal]);
    controller.current = mountEditor(
      { form: form.current!, suggestions: suggestions.current!, host: editorHost.current! },
      setSuggestions,
      own,
    );
    return () => {
      lifetime.abort();
      controller.current = null;
    };
  }, [signal]);
  useLayoutEffect(() => {
    controller.current?.updateSuggestions(suggestionState.selected);
  }, [suggestionState]);

  const label =
    revision &&
    (!run?.data?.timeline.some(({ id }) => id === revision.sourceEntryId)
      ? t('historyChanged')
      : t('editing'));
  return (
    <form
      id="composer"
      className={dragging ? `${css.composer!} ${css.dragging!}` : css.composer!}
      ref={form}
      onKeyDownCapture={(event) => controller.current?.keydown(event, suggestionState)}
      onSubmit={(event) => {
        event.preventDefault();
        if (!signal.aborted) void send();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (!signal.aborted) void addFiles([...event.dataTransfer.files]);
      }}
    >
      <div id="draftMode" className={css['draft-mode']!} hidden={!revision}>
        <span>{label}</span>
        <button
          type="button"
          aria-label={t('cancelEditing')}
          onClick={() => {
            if (!signal.aborted) cancelEdit();
          }}
        >
          {t('cancel')}
        </button>
      </div>
      <input
        ref={input}
        type="file"
        name="attachments"
        multiple
        hidden
        onInput={({ currentTarget }) => {
          void addFiles([...(currentTarget.files ?? [])]).catch(report);
          currentTarget.value = '';
        }}
      />
      <div id="attachments" className={css.attachments!} hidden={!attachments.length}>
        {attachments.map((file, index) => (
          <div className={css.attachment!} key={file.key}>
            <FileAttachment
              file={{ ...file, size: decodedSize(file.data) }}
              data={file.data}
              open={attachmentTarget(file, visit()) ? () => openAttachment(file, visit()) : undefined}
              popup={attachmentTarget(file, visit()) === 'tab' ? undefined : 'dialog'}
              t={t}
            />
            <Button
              icon="close"
              label={t('removeFile', { name: file.name })}
              onClick={() => removeAttachment(index)}
            />
          </div>
        ))}
      </div>
      <SuggestionList
        t={t}
        text={text}
        formatError={formatError}
        state={suggestionState}
        host={suggestions}
        highlight={(selected) =>
          setSuggestions((previous) =>
            previous.selected === selected ? previous : { ...previous, selected },
          )
        }
      />
      <div id="promptEditor" ref={editorHost} />
      <div className={css['composer-footer']!}>
        <div className={css['composer-controls']!}>
          <div id="composerPolicy" className={css.composerPolicy!}>
            {renderSlot('conversation.composer-policy', {})}
          </div>
          <div id="composerTools" className={css['composer-actions']!}>
            {renderSlot('conversation.composer', {})}
          </div>
        </div>
        <div className={css['composer-secondary']!}>
          <div id="composerPrimary" className={css['composer-primary']!}>
            {renderSlot('conversation.composer-primary', {})}
          </div>
          {showStop ? (
            <Button
              id="stop"
              icon="stop"
              label={t('stop')}
              variant="primary"
              disabled={run?.operation === 'cancel' || task?.cancellationRequested}
              onClick={() => {
                if (!signal.aborted && task) cancelTask(task.id, signal);
              }}
            />
          ) : (
            <div id="composerSubmit">
              {renderSlot('conversation.composer-submit', { disabled, label: t('send') })}
            </div>
          )}
        </div>
      </div>
    </form>
  );
}
