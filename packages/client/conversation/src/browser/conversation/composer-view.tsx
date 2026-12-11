import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { Icon, IconButton, OverflowActions, FileTypeIcon } from '@mini-harness/ui-components';
import type { SlotProps, TranslateNS, PropsLocale } from '@mini-harness/ui-slots/browser/api';
import type { Context } from 'mini-harness/cordis';
import { createComposer, emptySuggestions, type Suggestions } from './composer.ts';
import { isRunning } from '@mini-harness/conversation/stream';
import { decodedSize } from '@mini-harness/input/attachment';
import type { PreviewResource } from '@mini-harness/file-preview/preview';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { emptySession } from './view.tsx';
import type { ComposerViewProps, DraftAttachment } from '../composer-api.ts';
import { FileAttachment } from './attachment-view.tsx';

function SuggestionList({
  id,
  state: { entries, selected, emptyText, error },
  host,
  highlight,
  t,
  text,
  formatError,
}: {
  id: string;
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
      id={id}
      className="suggestions"
      role="listbox"
      aria-label={t('inputSuggestions')}
      ref={host}
      hidden={!entries.length && !notice}
    >
      {entries.map((entry, index) => {
        const action = entry.expanded ? t('collapseFolder') : t('expandFolder');
        let kind: 'file' | 'directory' | 'directory-open' = 'file';
        if (entry.icon === 'folder') kind = 'directory';
        else if (entry.icon === 'folder-open') kind = 'directory-open';
        return (
          <button
            type="button"
            tabIndex={-1}
            key={index}
            id={id + '-option-' + index}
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
            {entry.icon && <FileTypeIcon path={entry.label} kind={kind} />}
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
  const { miniSlots: slots, miniSessions: sessions } = ctx;
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);
  const previewChanged = (listener: () => void) =>
    ctx.on('internal/service', (name) => {
      if (name === 'miniFilePreview') listener();
    });
  const Attachment = slots.bind(
    (owner: Observable<ComposerViewProps & { file: DraftAttachment; index: number }>, signal) => {
      const { file, workspaceId, scope } = owner.getSnapshot();
      const model = ctx.miniComposer.forScope(scope, signal, workspaceId);
      const resource: PreviewResource = {
        ...file,
        kind: 'memory',
        key: 'draft:' + file.key,
        size: decodedSize(file.data),
        signal,
      };
      return {
        hooks: {
          target: {
            getSnapshot: () => ctx.get('miniFilePreview')?.target(resource, workspaceId).kind,
            subscribe: previewChanged,
          },
        },
        open: () => {
          if (!signal.aborted) ctx.get('miniFilePreview')?.open(resource, workspaceId);
        },
        remove: () => model.removeAttachment(owner.getSnapshot().index),
      };
    },
    ({ file, useTarget, open, remove, t }) => {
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
  slots.register(
    'conversation.input.attachments',
    slots.bind(
      (owner: Observable<ComposerViewProps>, signal) => {
        const { scope, workspaceId } = owner.getSnapshot();
        return { hooks: { draft: ctx.miniComposer.forScope(scope, signal, workspaceId) }, Attachment };
      },
      ({ workspaceId, scope, signal, useDraft, Attachment }) => {
        const files = useDraft((draft) => draft.attachments);
        return (
          <div id="attachments" className="attachments" hidden={!files.length}>
            {files.map((file, index) => (
              <Attachment
                key={file.key}
                file={file}
                index={index}
                workspaceId={workspaceId}
                scope={scope}
                signal={signal}
              />
            ))}
          </div>
        );
      },
      'conversation',
    ),
    {},
  );
  ctx.miniComposer.command({
    name: 'file',
    aliases: ['attach', 'upload'],
    group: { en: 'Add', zh: '添加' },
    description: { en: 'Upload files from your device', zh: '从设备上传文件' },
    run({ source }) {
      const input = source.elements.namedItem('attachments');
      if (input instanceof HTMLInputElement) input.click();
    },
  });
  slots.register(
    'conversation.input.left',
    slots.bind(
      (_owner: Observable<ComposerViewProps>) => ({}),
      ({ t }) => (
        <IconButton
          name="attach"
          label={t('attachFiles')}
          onClick={({ currentTarget }) => {
            const input = currentTarget.form?.elements.namedItem('attachments');
            if (input instanceof HTMLInputElement) input.click();
          }}
        />
      ),
      'conversation',
    ),
    { id: 'attachments', order: -10 },
  );
  slots.register(
    'conversation.input.submit',
    ({ disabled, label }) => (
      <IconButton
        id="send"
        name="send"
        label={label}
        type="submit"
        data-variant="primary"
        disabled={disabled}
      />
    ),
    {},
  );
  slots.register(
    'conversation.input.placeholder',
    slots.bind(
      (_owner: Observable<ComposerViewProps & { matched: true }>) => ({}),
      ({ t }) => (
        <span className="composer-placeholder" aria-hidden="true">
          {t('promptPlaceholder')}
        </span>
      ),
      'conversation',
    ),
    { id: 'default', priority: -100, select: () => true as const },
  );
  slots.register(
    'conversation.composer',
    slots.bind(
      (_owner: Observable<ComposerViewProps & { matched: true }>) => ({
        bar: slots.outlet('conversation.composer.bar'),
      }),
      ({ bar, workspaceId }) => <Slot outlet={bar} owner={{ workspaceId }} />,
      'conversation',
    ),
    {
      id: 'input',
      priority: -100,
      select: () => true as const,
      children: { 'conversation.composer.bar': { kind: 'single', scope: 'session-maybe' } },
    },
  );
  slots.register(
    'conversation.input.activity',
    slots.bind(
      (owner: Observable<SlotProps<'conversation.input.activity'>>, signal) => {
        const { scope } = owner.getSnapshot();
        const session = scope.kind === 'session' ? sessions.acquire(scope.sessionId, signal) : undefined;
        return {
          hooks: { session: session ?? emptySession },
          submit: slots.outlet('conversation.input.submit'),
          cancel: () => {
            void session?.cancel().catch((error) => {
              if (!signal.aborted) report(error);
            });
          },
        };
      },
      ({ showStop, disabled, useSession, submit, cancel, t }) => {
        const operation = useSession((value) => value?.operation);
        return showStop ? (
          <IconButton
            id="stop"
            name="stop"
            label={t('stopResponse')}
            data-variant="primary"
            disabled={operation === 'cancel'}
            onClick={cancel}
          />
        ) : (
          <div id="composerSubmit">
            <Slot outlet={submit} owner={{ disabled, label: t('send') }} />
          </div>
        );
      },
      'conversation',
    ),
    { children: { 'conversation.input.submit': { kind: 'single', scope: 'session-maybe' } } },
  );
  slots.register(
    'conversation.composer.bar',
    slots.bind(
      (owner: Observable<ComposerViewProps>, signal) => {
        const { scope, workspaceId } = owner.getSnapshot();
        const model = ctx.miniComposer.forScope(scope, signal, workspaceId);
        const session = scope.kind === 'session' ? sessions.acquire(scope.sessionId, signal) : undefined;
        return {
          hooks: { draft: model, session: session ?? emptySession },
          outlets: {
            attachments: slots.outlet('conversation.input.attachments'),
            dock: slots.outlet('conversation.input.dock'),
            overlay: slots.outlet('conversation.input.overlay'),
            left: slots.outlet('conversation.input.left'),
            right: slots.outlet('conversation.input.right'),
            activity: slots.outlet('conversation.input.activity'),
            placeholder: slots.outlet('conversation.input.placeholder'),
            plan: slots.outlet('conversation.input.plan'),
            permission: slots.outlet('conversation.input.permission'),
            model: slots.outlet('conversation.input.model'),
          },
          mountEditor: (
            nodes: Parameters<typeof createComposer>[1],
            update: Parameters<typeof createComposer>[2],
            view: AbortSignal,
          ) => createComposer(ctx, nodes, update, view, model, workspaceId),
          send: (source: HTMLFormElement) => model.send(source),
          addFiles: (files: File[]) => model.addFiles(files),
          cancelEdit: () => model.cancelEdit(),
          report,
        };
      },
      function Composer({
        scope,
        workspaceId,
        signal,
        useDraft,
        useSession,
        outlets,
        mountEditor,
        send,
        addFiles,
        cancelEdit,
        report,
        t,
        text,
        formatError,
      }) {
        const draft = useDraft((value) => value);
        const run = useSession((value) => value);
        const { attachments, revision } = draft;
        const hasInput = Boolean(draft.text.trim() || attachments.length || draft.loading);
        const showStop = isRunning(run?.data?.run) && !hasInput;
        const disabled =
          !hasInput ||
          draft.loading ||
          draft.awaitingAcceptance ||
          Boolean(run && !run.data) ||
          Boolean(run?.operation) ||
          Boolean(revision && !run?.data?.timeline.some(({ id }) => id === revision.sourceEntryId));
        const suggestionId = useId();
        const form = useRef<HTMLFormElement>(null),
          suggestions = useRef<HTMLDivElement>(null),
          editorHost = useRef<HTMLDivElement>(null);
        const controller = useRef<ReturnType<typeof createComposer>>(null);
        const [suggestionState, setSuggestions] = useState(emptySuggestions);
        const [dragging, setDragging] = useState(false);
        useLayoutEffect(() => {
          const lifetime = new AbortController();
          controller.current = mountEditor(
            { form: form.current!, suggestions: suggestions.current!, host: editorHost.current! },
            setSuggestions,
            AbortSignal.any([signal, lifetime.signal]),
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
        const owner = { workspaceId };
        return (
          <form
            id="composer"
            data-session-id={scope.kind === 'session' ? scope.sessionId : undefined}
            data-workspace-id={workspaceId}
            className={dragging ? 'composer dragging' : 'composer'}
            ref={form}
            onKeyDownCapture={(event) => controller.current?.keydown(event, suggestionState)}
            onSubmit={(event) => {
              event.preventDefault();
              if (!signal.aborted) void send(event.currentTarget);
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
              type="file"
              name="attachments"
              multiple
              hidden
              onInput={({ currentTarget }) => {
                void addFiles([...(currentTarget.files ?? [])]).catch(report);
                currentTarget.value = '';
              }}
            />
            <Slot outlet={outlets.attachments} owner={owner} />
            <Slot outlet={outlets.dock} owner={owner} />
            <SuggestionList
              id={suggestionId}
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
            <div className="composer-editor">
              <div id="promptEditor" ref={editorHost} />
              {!draft.text && <Slot outlet={outlets.placeholder} owner={owner} />}
              <Slot outlet={outlets.overlay} owner={owner} />
            </div>
            <div className="composer-footer ui-row">
              <div className="ui-row ui-fill">
                <div id="composerPolicy">
                  <Slot outlet={outlets.permission} owner={owner} />
                </div>
                <Slot
                  outlet={outlets.left}
                  owner={owner}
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
                  {scope.kind === 'session' && <Slot outlet={outlets.plan} owner={owner} />}
                  <Slot outlet={outlets.model} owner={owner} />
                  <Slot outlet={outlets.right} owner={owner} />
                </div>
                <Slot outlet={outlets.activity} owner={{ ...owner, showStop, disabled }} />
              </div>
            </div>
          </form>
        );
      },
      'conversation',
    ),
    {
      children: {
        'conversation.input.attachments': { kind: 'single', scope: 'session-maybe' },
        'conversation.input.dock': { kind: 'list', scope: 'session-maybe' },
        'conversation.input.overlay': { kind: 'list', scope: 'session-maybe' },
        'conversation.input.left': { kind: 'list', scope: 'session-maybe' },
        'conversation.input.right': { kind: 'list', scope: 'session-maybe' },
        'conversation.input.activity': { kind: 'single', scope: 'session-maybe' },
        'conversation.input.placeholder': { kind: 'chain', scope: 'session-maybe' },
        'conversation.input.plan': { kind: 'single', scope: 'session' },
        'conversation.input.permission': { kind: 'single', scope: 'session-maybe' },
        'conversation.input.model': { kind: 'single', scope: 'session-maybe' },
      },
    },
  );
}
