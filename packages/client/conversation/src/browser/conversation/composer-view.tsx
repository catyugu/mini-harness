import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import {
  Icon,
  IconButton,
  OverflowActions,
  OptionList,
  type OptionListHandle,
  FileTypeIcon,
  Button,
} from '@mini-harness/ui-components';
import type {
  FactoryViewProps,
  SlotProps,
  TranslateNS,
  PropsLocale,
} from '@mini-harness/ui-slots/browser/api';
import type { Context } from 'mini-harness/cordis';
import { createComposer, emptySuggestions, type Suggestions } from './composer.ts';
import { isRunning } from '@mini-harness/conversation/stream';
import { attachmentLimits, decodedSize } from '@mini-harness/input/attachment';
import type { PreviewResource } from '@mini-harness/file-preview/preview';
import type { Observable } from '@mini-harness/ui-runtime/observable';
import { emptySession } from './view.tsx';
import type { ComposerViewProps, DraftAttachment } from '../composer-api.ts';
import { composerIdentity } from './composer-model.ts';
import { FileAttachment } from './attachment-view.tsx';

function SuggestionList({
  id,
  state: { entries, selected, emptyText, error },
  host,
  highlight,
  dismiss,
  t,
  text,
  formatError,
}: {
  id: string;
  state: Suggestions;
  host: RefObject<OptionListHandle | null>;
  highlight(index: number): void;
  dismiss(): void;
  t: TranslateNS<'conversation'>;
  text: PropsLocale<'conversation'>['text'];
  formatError: PropsLocale<'conversation'>['formatError'];
}) {
  const notice = error === undefined ? emptyText : formatError(error);
  return (
    <OptionList
      id={id}
      label={t('inputSuggestions')}
      className="suggestions"
      hidden={!entries.length && !notice}
      ref={host}
      focus="active-descendant"
      active={String(selected)}
      selected={String(selected)}
      onActiveChange={(id) => highlight(Number(id))}
      onSelect={(id, { tab }) => entries[Number(id)]?.run(tab)}
      onDismiss={dismiss}
      activateOnTab
      items={entries.map((entry, index) => ({
        id: String(index),
        label: entry.label,
        ariaLabel: entry.file
          ? entry.label
          : [entry.label, entry.group && text(entry.group), entry.description && text(entry.description)]
              .filter(Boolean)
              .join(' '),
        className: entry.file ? 'reference-option' : '',
        style: entry.file ? ({ '--file-depth': Math.min(entry.depth ?? 0, 8) } as CSSProperties) : undefined,
        content: (
          <>
            {entry.expanded !== undefined && (
              <Icon
                name="chevron"
                className={entry.expanded ? 'folder-chevron expanded' : 'folder-chevron'}
              />
            )}
            {entry.file && <FileTypeIcon {...entry.file} />}
            <strong>{entry.label}</strong>
            {entry.group && <small className="suggestion-group">{text(entry.group)}</small>}
            {entry.description && <small className="suggestion-description">{text(entry.description)}</small>}
          </>
        ),
      }))}
    >
      {!entries.length && notice && (
        <p className="suggestions-empty hint" role="status">
          {notice}
        </p>
      )}
    </OptionList>
  );
}

export function registerComposer(ctx: Context) {
  const { miniSlots: slots, miniSessions: sessions } = ctx;
  const previewChanged = (listener: () => void) =>
    ctx.on('internal/service', (name) => {
      if (name === 'miniFilePreview') listener();
    });
  const Attachment = slots.bind(
    (
      owner: Observable<
        Pick<
          SlotProps<'conversation.input.attachments'>,
          'scope' | 'signal' | 'workspaceId' | 'locked' | 'removeAttachment'
        > & { file: DraftAttachment }
      >,
      signal,
    ) => {
      const { file, workspaceId } = owner.getSnapshot();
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
      };
    },
    'conversation',
  )(({ file, locked, useTarget, open, removeAttachment, t }) => {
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
        <IconButton
          name="close"
          label={t('removeFile', { name: file.name })}
          disabled={locked}
          onClick={() => removeAttachment(file.key)}
        />
      </div>
    );
  });
  slots.register(
    'conversation.input.attachments',
    slots.bind(
      (_owner: Observable<SlotProps<'conversation.input.attachments'>>) => ({ Attachment }),
      'conversation',
    )(function Attachments({
      workspaceId,
      scope,
      signal,
      locked,
      attachments,
      loading,
      error,
      removeAttachment,
      Attachment,
      t,
      formatError,
    }) {
      return (
        <>
          <div className="attachments" hidden={!attachments.length} aria-busy={loading}>
            {attachments.map((file) => (
              <Attachment
                key={file.key}
                file={file}
                workspaceId={workspaceId}
                locked={locked}
                removeAttachment={removeAttachment}
                scope={scope}
                signal={signal}
              />
            ))}
          </div>
          {loading && (
            <p className="hint" role="status">
              {t('loadingAttachments')}
            </p>
          )}
          {error !== undefined && (
            <p className="status error" role="status">
              {formatError(error)}
            </p>
          )}
        </>
      );
    }),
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
      (_owner: Observable<SlotProps<'conversation.input.left'>>) => ({}),
      'conversation',
    )(({ locked, t }) => (
      <IconButton
        disabled={locked}
        name="attach"
        label={t('attachFiles')}
        onClick={({ currentTarget }) => {
          const input = currentTarget.form?.elements.namedItem('attachments');
          if (input instanceof HTMLInputElement) input.click();
        }}
      />
    )),
    { id: 'attachments', order: -10 },
  );
  slots.register(
    'conversation.input.submit',
    ({ disabled, label }) => (
      <IconButton name="send" label={label} type="submit" data-variant="primary" disabled={disabled} />
    ),
    {},
  );
  slots.registerFactory(
    'conversation.composer.input',
    function Input({
      workspaceId,
      scope,
      disabled,
      blocked,
      onRequestWorkspace,
    }: FactoryViewProps<'conversation.composer.input'>) {
      return (
        <Slot
          key={composerIdentity(scope, workspaceId)}
          name="conversation.composer.bar"
          owner={{ workspaceId, disabled, blocked, onRequestWorkspace }}
        />
      );
    },
    {
      scope: 'session-maybe',
      slots: {},
      children: { 'conversation.composer.bar': { kind: 'single', scope: 'session-maybe' } },
    },
  );
  const Input = slots.factory('conversation.composer.input');
  slots.register(
    'conversation.composer',
    function DefaultInput({ workspaceId, disabled, blocked, onRequestWorkspace }) {
      return (
        <Input
          workspaceId={workspaceId}
          disabled={disabled}
          blocked={blocked}
          onRequestWorkspace={onRequestWorkspace}
        />
      );
    },
    { id: 'input', priority: -100, select: () => true as const },
  );
  slots.register(
    'conversation.composer.bar',
    slots.bind((owner: Observable<ComposerViewProps>, signal) => {
      const { scope, workspaceId } = owner.getSnapshot();
      const model = ctx.miniComposer.forScope(scope, signal, workspaceId);
      const session = scope.kind === 'session' ? sessions.acquire(scope.sessionId, signal) : undefined;
      const locked = () =>
        signal.aborted || owner.getSnapshot().disabled || owner.getSnapshot().blocked !== undefined;
      const addFiles = async (files: readonly File[]) => {
        if (!locked()) await model.addFiles(files);
      };
      return {
        hooks: {
          draft: model,
          session: session ?? emptySession,
          activity: slots.outlet('conversation.input.activity'),
        },
        cancel: () => {
          void session?.cancel().catch((error) => {
            if (!signal.aborted) ctx.emit('conversation/feedback', error, { scope, workspaceId });
          });
        },
        mountEditor: (
          nodes: Parameters<typeof createComposer>[1],
          update: Parameters<typeof createComposer>[2],
          view: AbortSignal,
        ) => createComposer(ctx, nodes, update, view, model, addFiles, scope, workspaceId),
        send: (source: HTMLFormElement) => model.send(source),
        addFiles,
        removeAttachment: (key: DraftAttachment['key']) => {
          if (!locked())
            model.removeAttachment(model.getSnapshot().attachments.findIndex((file) => file.key === key));
        },
        cancelEdit: () => model.cancelEdit(),
      };
    }, 'conversation')(function Composer({
      scope,
      workspaceId,
      disabled: ownerDisabled = false,
      blocked,
      onRequestWorkspace,
      signal,
      useDraft,
      useSession,
      useActivity,
      cancel,
      mountEditor,
      send,
      addFiles,
      removeAttachment,
      cancelEdit,
      t,
      text,
      formatError,
    }) {
      const draft = useDraft((value) => value);
      const run = useSession((value) => value);
      const { attachments, revision } = draft;
      const hasInput = Boolean(draft.text.trim() || attachments.length || draft.loading);
      const showStop = isRunning(run?.data?.run) && !hasInput;
      const locked = ownerDisabled || blocked !== undefined;
      const cannotSend =
        locked ||
        !hasInput ||
        draft.loading ||
        draft.awaitingAcceptance ||
        Boolean(run && !run.data) ||
        Boolean(run?.operation) ||
        Boolean(revision && !run?.data?.timeline.some(({ id }) => id === revision.sourceEntryId));
      const suggestionId = useId();
      const form = useRef<HTMLFormElement>(null),
        suggestions = useRef<OptionListHandle>(null),
        editorHost = useRef<HTMLDivElement>(null);
      const controller = useRef<ReturnType<typeof createComposer>>(null);
      const [suggestionState, setSuggestions] = useState(emptySuggestions);
      const [dragging, setDragging] = useState(false);
      const activity = useActivity((entries) => entries[0]);
      const [expandedBy, setExpandedBy] = useState<number>();
      const expanded = activity !== undefined && expandedBy === activity.id;
      function setActivity(active: boolean) {
        if (!activity || activity.signal.aborted) return;
        setExpandedBy(active ? activity.id : undefined);
      }
      useLayoutEffect(() => {
        const lifetime = new AbortController();
        controller.current = mountEditor(
          { form: form.current!, suggestions: suggestions.current!.element, host: editorHost.current! },
          setSuggestions,
          AbortSignal.any([signal, lifetime.signal]),
        );
        return () => {
          lifetime.abort();
          controller.current = null;
        };
      }, [signal]);
      useLayoutEffect(() => {
        controller.current?.setLocked(locked);
      }, [locked, signal]);
      useLayoutEffect(() => {
        controller.current?.updateSuggestions(suggestionState.selected);
      }, [suggestionState]);
      const label =
        revision &&
        (!run?.data?.timeline.some(({ id }) => id === revision.sourceEntryId)
          ? t('historyChanged')
          : t('editing'));
      const owner = { workspaceId, locked };
      return (
        <form
          data-session-id={scope.kind === 'session' ? scope.sessionId : undefined}
          data-workspace-id={workspaceId}
          className={dragging ? 'composer dragging' : 'composer'}
          data-activity-expanded={expanded}
          aria-disabled={ownerDisabled}
          ref={form}
          onKeyDownCapture={(event) =>
            controller.current?.keydown(event, suggestionState, suggestions.current)
          }
          onSubmit={(event) => {
            event.preventDefault();
            if (!signal.aborted && !cannotSend) void send(event.currentTarget);
          }}
          onDragOver={(event) => {
            if (locked) return;
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            if (locked) return;
            event.preventDefault();
            setDragging(false);
            if (!signal.aborted) void addFiles([...event.dataTransfer.files]);
          }}
        >
          <div className="draft-mode" hidden={!revision}>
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
            disabled={locked}
            multiple
            hidden
            onInput={({ currentTarget }) => {
              if (!locked) void addFiles([...(currentTarget.files ?? [])]);
              currentTarget.value = '';
            }}
          />
          <Slot
            name="conversation.input.attachments"
            owner={{
              ...owner,
              attachments,
              loading: draft.loading,
              error: draft.attachmentError,
              limits: attachmentLimits,
              canAcceptDrop: !locked,
              addFiles,
              removeAttachment,
            }}
          />
          <Slot name="conversation.input.dock" owner={owner} />
          <SuggestionList
            id={suggestionId}
            t={t}
            text={text}
            formatError={formatError}
            state={suggestionState}
            host={suggestions}
            dismiss={() => controller.current?.dismissSuggestions()}
            highlight={(selected) =>
              setSuggestions((previous) =>
                previous.selected === selected ? previous : { ...previous, selected },
              )
            }
          />
          {blocked && (
            <p className="hint" role="status">
              {blocked.reason}
            </p>
          )}
          {onRequestWorkspace && (
            <Button variant="quiet" onClick={onRequestWorkspace}>
              {t('chooseWorkspace')}
            </Button>
          )}
          <div className="composer-editor">
            <div ref={editorHost} />
            {!draft.text && (
              <div id={suggestionId + '-placeholder'} className="composer-placeholder">
                <Slot name="conversation.input.placeholder" owner={owner} fallback={t('promptPlaceholder')} />
              </div>
            )}
            <Slot name="conversation.input.overlay" owner={owner} />
          </div>
          <div className="composer-footer ui-row">
            <div className="ui-row ui-fill" hidden={expanded}>
              <div className="composer-permission">
                <Slot name="conversation.input.permission" owner={owner} />
              </div>
              <Slot
                name="conversation.input.left"
                owner={owner}
                place={(actions) => (
                  <OverflowActions
                    id={suggestionId + '-tools'}
                    className="ui-fill"
                    label={t('moreComposer')}
                    actions={actions}
                  />
                )}
              />
            </div>
            <div className="composer-secondary ui-row">
              <div className="ui-row" hidden={expanded}>
                {scope.kind === 'session' && <Slot name="conversation.input.plan" owner={owner} />}
                <Slot name="conversation.input.model" owner={{ workspaceId, locked: ownerDisabled }} />
                <Slot name="conversation.input.right" owner={owner} />
              </div>
              <Slot name="conversation.input.activity" owner={{ ...owner, onActiveChange: setActivity }} />
              {showStop ? (
                <IconButton
                  name="stop"
                  label={t('stopResponse')}
                  data-variant="primary"
                  disabled={ownerDisabled || run?.operation === 'cancel'}
                  onClick={cancel}
                />
              ) : (
                <Slot name="conversation.input.submit" owner={{ disabled: cannotSend, label: t('send') }} />
              )}
            </div>
          </div>
        </form>
      );
    }),
    {
      children: {
        'conversation.input.attachments': { kind: 'single', scope: 'session-maybe' },
        'conversation.input.dock': { kind: 'list', scope: 'session-maybe' },
        'conversation.input.overlay': { kind: 'list', scope: 'session-maybe' },
        'conversation.input.left': { kind: 'list', scope: 'session-maybe' },
        'conversation.input.right': { kind: 'list', scope: 'session-maybe' },
        'conversation.input.activity': { kind: 'single', scope: 'session-maybe' },
        'conversation.input.submit': { kind: 'single', scope: 'session-maybe' },
        'conversation.input.placeholder': { kind: 'chain', scope: 'session-maybe' },
        'conversation.input.plan': { kind: 'single', scope: 'session' },
        'conversation.input.permission': { kind: 'single', scope: 'session-maybe' },
        'conversation.input.model': { kind: 'single', scope: 'session-maybe' },
      },
    },
  );
}
