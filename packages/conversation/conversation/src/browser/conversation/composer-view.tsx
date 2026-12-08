import { SendButton } from './send-button.tsx';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type RefObject,
} from 'react';
import { Icon, IconButton, OverflowActions } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { promptEditor } from './prompt-editor.ts';
import { createComposer, emptySuggestions, type Suggestions } from './composer.ts';
import { isRunning } from '@mini-harness/conversation-execution/stream';
import { decodedSize } from '@mini-harness/input/attachment';
import { attachmentPlacement } from '@mini-harness/file-preview/browser/api';
import type { DraftAttachment } from '../composer-api.ts';
import { FileAttachment } from './attachment-view.tsx';

function DraftFile({
  ctx,
  file,
  index,
  signal,
  visit,
  previewAvailable,
}: {
  ctx: Context;
  file: DraftAttachment;
  index: number;
  signal: AbortSignal;
  visit: AbortSignal;
  previewAvailable: boolean;
}) {
  const { miniComposer: model, miniSelection: selection } = ctx;
  const scope = selection.scope();
  const lifetime = useRef<AbortController>(null);
  useLayoutEffect(
    () => () => {
      lifetime.current?.abort();
      lifetime.current = null;
    },
    [visit, signal],
  );
  const size = decodedSize(file.data);
  return (
    <div className="attachment">
      <FileAttachment
        file={{ ...file, size }}
        open={
          previewAvailable && scope
            ? () =>
                ctx.get('miniFilePreview')?.open(
                  {
                    kind: 'memory',
                    ...scope,
                    ...file,
                    key: 'draft:' + file.key,
                    size,
                    signal: AbortSignal.any([
                      signal,
                      visit,
                      (lifetime.current ??= new AbortController()).signal,
                    ]),
                  },
                  attachmentPlacement(file.name, file.mimeType),
                )
            : undefined
        }
      />
      <IconButton name="close" label={'Remove ' + file.name} onClick={() => model.removeAttachment(index)} />
    </div>
  );
}

function SuggestionList({
  state: { entries, selected, emptyText },
  host,
  highlight,
}: {
  state: Suggestions;
  host: RefObject<HTMLDivElement | null>;
  highlight(index: number): void;
}) {
  return (
    <div
      id="suggestions"
      className="suggestions"
      role="listbox"
      aria-label="Input suggestions"
      ref={host}
      hidden={!entries.length && !emptyText}
    >
      {entries.map((entry, index) => (
        <button
          type="button"
          tabIndex={-1}
          key={index}
          id={'input-option-' + index}
          className={entry.icon ? 'ui-option reference-option' : 'ui-option'}
          role="option"
          aria-selected={index === selected}
          aria-label={
            entry.expanded === undefined
              ? undefined
              : entry.label + (entry.expanded ? ', collapse folder' : ', expand folder')
          }
          style={
            entry.icon ? ({ '--file-depth': Math.min(entry.depth ?? 0, 8) } as CSSProperties) : undefined
          }
          onMouseDown={(event) => event.preventDefault()}
          onPointerMove={() => highlight(index)}
          onClick={() => entry.run()}
        >
          {entry.expanded !== undefined && (
            <Icon name="chevron" className={entry.expanded ? 'folder-chevron expanded' : 'folder-chevron'} />
          )}
          {entry.icon && <Icon name={entry.icon} />}
          <strong>{entry.label}</strong>
          {entry.group && <small className="suggestion-group">{entry.group}</small>}
          {entry.description && <small className="suggestion-description">{entry.description}</small>}
        </button>
      ))}
      {!entries.length && emptyText && (
        <p className="suggestions-empty hint" role="status">
          {emptyText}
        </p>
      )}
    </div>
  );
}

export function registerComposer(ctx: Context) {
  const { miniRunProjection: runs, miniComposer: model, miniSelection: selection } = ctx;
  const subscribeRun = (listener: () => void) => runs.subscribe(['run', 'status', 'history'], listener);
  const subscribeSelection = (listener: () => void) => ctx.on('selection/changed', listener);
  const subscribePreview = (listener: () => void) =>
    ctx.on('internal/service', (name) => {
      if (name === 'miniFilePreview') listener();
    });
  const openFile = (path: string) => {
    const workspaceId = selection.scope()?.workspaceId;
    if (workspaceId) ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId, path }, 'sidebar');
  };
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);

  const slots = ctx.miniSlots;
  const policy = slots.declare('conversation.composer-policy', 'single');
  const delivery = slots.declare('conversation.composer-delivery', 'single');
  const primary = slots.declare('conversation.composer-primary', 'single');
  const submit = slots.declare('conversation.composer-submit', 'single');
  const tools = slots.declare('conversation.composer', 'list');
  slots.register('conversation.composer-submit', () => <SendButton model={model} runs={runs} />, {
    key: 'send',
  });

  ctx.miniSlots.register(
    'conversation.composer-view',
    function Composer({ signal }) {
      const attachments = useSyncExternalStore(model.subscribe, () => model.draft().attachments);
      const revision = useSyncExternalStore(model.subscribe, () => model.draft().revision);
      const visit = useSyncExternalStore(subscribeSelection, () => selection.signal);
      const previewAvailable = useSyncExternalStore(subscribePreview, () =>
        Boolean(ctx.get('miniFilePreview')),
      );
      const run = useSyncExternalStore(subscribeRun, runs.get);
      const form = useRef<HTMLFormElement>(null);
      const suggestions = useRef<HTMLDivElement>(null);
      const [suggestionState, setSuggestions] = useState(emptySuggestions);
      const editorHost = useRef<HTMLDivElement>(null);
      const controller = useRef<ReturnType<typeof createComposer>>(null);
      const [dragging, setDragging] = useState(false);

      useLayoutEffect(() => {
        const lifetime = new AbortController();
        const own = AbortSignal.any([signal, lifetime.signal]);
        const editor = promptEditor(editorHost.current!, openFile, own, (text, start, end, composing) => {
          model.setText(text, start, end);
          if (!composing) controller.current?.refresh();
        });
        const ui = createComposer(ctx, form.current!, suggestions.current!, setSuggestions, editor, own);
        controller.current = ui;
        let previousVisit: AbortSignal | undefined;
        function sync(focus = false) {
          const { text } = model.draft();
          const changedVisit = previousVisit !== selection.signal;
          const changed = changedVisit || editor.value !== text;
          if (changed) {
            previousVisit = selection.signal;
            editor.sync(text, model.cursor(), changedVisit);
            ui.resetSuggestions();
          }
          if (focus) {
            editor.focus();
            editor.select(model.cursor());
          }
          if (changed || focus) ui.refresh();
        }
        const subscriptions = [
          ctx.on('composer/changed', sync),
          ctx.on('composer/completions-changed', () => ui.refresh(true)),
          ctx.on('composer/focus', () => editor.focus()),
        ];
        own.addEventListener('abort', () => subscriptions.forEach((dispose) => dispose()), { once: true });
        sync();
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
        (revision.expectedLeafId !== run.history?.leafId
          ? 'History changed. Copy your edits or cancel editing.'
          : revision.missingAttachments.length
            ? 'Editing a new branch. Reattach: ' + revision.missingAttachments.join(', ')
            : 'Editing message · creates a new conversation branch');
      return (
        <form
          id="composer"
          className={dragging ? 'composer dragging' : 'composer'}
          ref={form}
          onKeyDownCapture={(event) => controller.current?.keydown(event, suggestionState)}
          onSubmit={(event) => {
            event.preventDefault();
            if (!signal.aborted && controller.current && !controller.current.submitCommand())
              void model.send();
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            if (!signal.aborted) void model.addFiles([...event.dataTransfer.files]);
          }}
        >
          <div id="draftMode" className="draft-mode" hidden={!revision}>
            <span>{label}</span>
            <button
              type="button"
              aria-label="Cancel editing"
              onClick={() => {
                if (!signal.aborted) model.cancelEdit();
              }}
            >
              Cancel
            </button>
          </div>
          <div id="attachments" className="attachments" hidden={!attachments.length}>
            {attachments.map((file, index) => (
              <DraftFile
                key={file.key}
                ctx={ctx}
                file={file}
                index={index}
                signal={signal}
                visit={visit}
                previewAvailable={previewAvailable}
              />
            ))}
          </div>
          <SuggestionList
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
                    label="More composer controls"
                    actions={actions}
                  />
                )}
              />
            </div>
            <div className="composer-secondary ui-row">
              <div id="composerPrimary" className="ui-row">
                <Slot outlet={primary} />
              </div>
              <div id="composerDelivery">
                <Slot outlet={delivery} />
              </div>
              <div className="ui-row ui-fixed">
                <IconButton
                  id="stop"
                  name="stop"
                  label="Stop response"
                  data-variant="primary"
                  hidden={!isRunning(run.run)}
                  disabled={run.status === 'cancelling'}
                  onClick={() => {
                    if (!signal.aborted) void runs.cancel().catch(report);
                  }}
                />
                <div id="composerSubmit">
                  <Slot outlet={submit} />
                </div>
              </div>
            </div>
          </div>
        </form>
      );
    },
    { key: 'composer' },
  );
}
