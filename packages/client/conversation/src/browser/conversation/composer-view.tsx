import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Icon, IconButton, OverflowActions } from '@mini-harness/ui-components';
import type { SlotViewProps, TranslateNS, PropsLocale } from '@mini-harness/ui-slots/browser/api';
import type { Context } from 'mini-harness/cordis';
import { createComposer, emptySuggestions, type Suggestions } from './composer.ts';
import { isRunning } from '@mini-harness/conversation/stream';
import { decodedSize } from '@mini-harness/input/attachment';
import type { PreviewResource } from '@mini-harness/file-preview/preview';
import type { DraftAttachment } from '../composer-api.ts';
import { FileAttachment } from './attachment-view.tsx';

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
  return (
    <div
      id="suggestions"
      className="suggestions"
      role="listbox"
      aria-label={t('inputSuggestions')}
      ref={host}
      hidden={!entries.length && !notice}
    >
      {entries.map((entry, index) => {
        const action = entry.expanded ? t('collapseFolder') : t('expandFolder');
        return (
          <button
            type="button"
            tabIndex={-1}
            key={index}
            id={'input-option-' + index}
            className={entry.icon ? 'ui-option reference-option' : 'ui-option'}
            role="option"
            aria-selected={index === selected}
            aria-label={entry.expanded === undefined ? undefined : entry.label + action}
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
                className={entry.expanded ? 'folder-chevron expanded' : 'folder-chevron'}
              />
            )}
            {entry.icon && <Icon name={entry.icon} />}
            <strong>{entry.label}</strong>
            {entry.group && <small className="suggestion-group">{text(entry.group)}</small>}
            {entry.description && <small className="suggestion-description">{text(entry.description)}</small>}
          </button>
        );
      })}
      {!entries.length && notice && (
        <p className="suggestions-empty hint" role="status">
          {notice}
        </p>
      )}
    </div>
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
  const policy = slots.declare('conversation.composer-policy', 'single');
  const primary = slots.declare('conversation.composer-primary', 'single');
  const submit = slots.declare('conversation.composer-submit', 'single');
  const tools = slots.declare('conversation.composer', 'list');
  const input = { current: null as HTMLInputElement | null };
  const openAttachments = () => input.current?.click();
  slots.register(
    'conversation.composer',
    slots.bind(
      (_owner: SlotViewProps) => ({ openAttachments }),
      ({ openAttachments, t }) => (
        <IconButton name="attach" label={t('attachFiles')} onClick={openAttachments} />
      ),
      'conversation',
    ),
    { key: 'attachments', order: -10 },
  );
  slots.register(
    'conversation.composer-submit',
    function SendButton({ disabled, label }) {
      return (
        <IconButton
          id="send"
          name="send"
          label={label}
          type="submit"
          data-variant="primary"
          disabled={disabled}
        />
      );
    },
    { key: 'send' },
  );

  model.command({
    name: 'file',
    aliases: ['attach', 'upload'],
    group: { en: 'Add', zh: '添加' },
    description: { en: 'Upload files from your device', zh: '从设备上传文件' },
    run: openAttachments,
  });
  const Attachment = slots.bind(
    (owner: { file: DraftAttachment; index: number; signal: AbortSignal }, viewSignal) => {
      const resource: PreviewResource = {
        ...owner.file,
        kind: 'memory',
        key: 'draft:' + owner.file.key,
        size: decodedSize(owner.file.data),
        signal: viewSignal,
      };
      const workspaceId = selection.selectedWorkspace;
      return {
        hooks: {
          target: {
            getSnapshot: () => ctx.get('miniFilePreview')?.target(resource, workspaceId).kind,
            subscribe: previewChanged,
          },
        },
        open: () => {
          if (!owner.signal.aborted) ctx.get('miniFilePreview')?.open(resource, workspaceId);
        },
        remove: () => model.removeAttachment(owner.index),
      };
    },
    function DraftFile({ file, useTarget, open, remove, t }) {
      const target = useTarget((value) => value);
      return (
        <div className="attachment">
          <FileAttachment
            file={{ ...file, size: decodedSize(file.data) }}
            data={file.data}
            open={target ? open : undefined}
            popup={target && target !== 'tab' ? 'dialog' : undefined}
            t={t}
          />
          <IconButton name="close" label={t('removeFile', { name: file.name })} onClick={remove} />
        </div>
      );
    },
    'conversation',
  );

  ctx.miniSlots.register(
    'conversation.composer-view',
    slots.bind(
      (owner: SlotViewProps) => ({
        hooks: { draft: model, session: current, selection },
        Attachment,
        outlets: { policy, primary, submit, tools },
        input,
        mountEditor: (
          nodes: Parameters<typeof createComposer>[1],
          update: Parameters<typeof createComposer>[2],
          signal: AbortSignal,
        ) => createComposer(ctx, nodes, update, signal),
        send: () => model.send(),
        addFiles: (files: File[]) => model.addFiles(files),
        cancelEdit: () => model.cancelEdit(),
        cancel: () => {
          const visit = current.signal;
          void current
            .current()
            ?.cancel()
            .catch((error) => {
              if (!owner.signal.aborted && !visit.aborted) report(error);
            });
        },
        report,
        visit: () => ctx.miniSessions.current.signal,
      }),
      function Composer({
        signal,
        useDraft,
        useSession,
        useSelection,
        Attachment,
        outlets,
        input,
        mountEditor,
        send,
        addFiles,
        cancelEdit,
        cancel,
        report,
        visit,
        t,
        text,
        formatError,
      }) {
        const draft = useDraft((value) => value);
        const { attachments, revision } = draft;
        useSelection((value) => value);
        const run = useSession((value) => value);
        const { policy, primary, submit, tools } = outlets;
        const hasInput = Boolean(draft.text.trim() || attachments.length || draft.loading);
        const showStop = isRunning(run?.data?.run) && !hasInput;
        const disabled =
          !hasInput ||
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
            className={dragging ? 'composer dragging' : 'composer'}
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
            <div id="draftMode" className="draft-mode" hidden={!revision}>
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
            <div id="attachments" className="attachments" hidden={!attachments.length}>
              {attachments.map((file, index) => (
                <Attachment key={file.key} file={file} index={index} signal={visit()} />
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
            <div className="composer-footer ui-row">
              <div className="ui-row ui-fill">
                <div id="composerPolicy">
                  <Slot outlet={policy} />
                </div>
                <Slot
                  outlet={tools}
                  place={(actions) => (
                    <OverflowActions
                      id="composerTools"
                      className="ui-fill"
                      label={t('moreComposer')}
                      actions={actions}
                    />
                  )}
                />
              </div>
              <div className="composer-secondary ui-row">
                <div id="composerPrimary" className="ui-row">
                  <Slot outlet={primary} />
                </div>
                {showStop ? (
                  <IconButton
                    id="stop"
                    name="stop"
                    label={t('stopResponse')}
                    data-variant="primary"
                    disabled={run?.operation === 'cancel'}
                    onClick={() => {
                      if (!signal.aborted) cancel();
                    }}
                  />
                ) : (
                  <div id="composerSubmit">
                    <Slot outlet={submit} owner={{ disabled, label: t('send') }} />
                  </div>
                )}
              </div>
            </div>
          </form>
        );
      },
      'conversation',
    ),
    {
      key: 'composer',
      children: [
        'conversation.composer-policy',
        'conversation.composer-primary',
        'conversation.composer-submit',
        'conversation.composer',
      ],
    },
  );
}
