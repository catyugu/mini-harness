import { SendButton } from './send-button.tsx';
import { Slot } from '@mini-harness/ui-slots/browser/slot';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { onView } from '@mini-harness/ui-runtime/view-events';
import { IconButton, OverflowActions } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { promptEditor } from './prompt-editor.ts';
import { createComposer } from './composer.ts';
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
}: {
  ctx: Context;
  file: DraftAttachment;
  index: number;
  signal: AbortSignal;
}) {
  const { miniComposer: model, miniSelection: selection } = ctx;
  const scope = selection.scope();
  const visit = selection.signal;
  const preview = scope && ctx.get('miniFilePreview');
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
          preview && scope
            ? () =>
                preview.open(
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

export function registerComposer(ctx: Context) {
  const { miniRunProjection: runs, miniComposer: model, miniSelection: selection } = ctx;
  const subscribeRun = (listener: () => void) => runs.subscribe(['run', 'status', 'history'], listener);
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
      const draft = useSyncExternalStore(model.subscribe, model.draft);
      const run = useSyncExternalStore(subscribeRun, runs.get);
      const form = useRef<HTMLFormElement>(null);
      const suggestions = useRef<HTMLDivElement>(null);
      const editorHost = useRef<HTMLDivElement>(null);
      const controller = useRef<ReturnType<typeof createComposer>>(null);
      const [dragging, setDragging] = useState(false);

      useLayoutEffect(() => {
        const lifetime = new AbortController();
        const own = AbortSignal.any([signal, lifetime.signal]);
        const editor = promptEditor(editorHost.current!, openFile, own);
        const ui = createComposer(ctx, form.current!, suggestions.current!, editor, own);
        controller.current = ui;
        let previousScope = '';
        function sync(focus = false) {
          const { text } = model.draft();
          const scope = selection.activeConversation ?? 'workspace:' + selection.selectedWorkspace;
          const changedVisit = previousScope !== scope;
          if (changedVisit || editor.value !== text) {
            previousScope = scope;
            editor.sync(text, model.cursor(), changedVisit);
            ui.resetSuggestions();
          }
          if (focus) {
            editor.focus();
            editor.select(model.cursor());
            ui.refresh(true);
          }
        }
        editor.element.addEventListener(
          'keydown',
          (event) => {
            if (
              !event.defaultPrevented &&
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.isComposing &&
              !editor.composing &&
              event.keyCode !== 229
            ) {
              event.preventDefault();
              form.current?.requestSubmit();
            }
          },
          { capture: true, signal: own },
        );
        editor.element.addEventListener(
          'draft-change',
          () => model.setText(editor.value, editor.start, editor.end),
          { signal: own },
        );
        onView(ctx, own, 'composer/changed', (focus) => {
          sync(focus);
          ui.refresh(true);
        });
        onView(ctx, own, 'composer/focus', () => editor.focus());
        sync();
        return () => {
          lifetime.abort();
          controller.current = null;
        };
      }, [signal]);

      const revision = draft.revision;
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
          <div id="attachments" className="attachments" hidden={!draft.attachments.length}>
            {draft.attachments.map((file, index) => (
              <DraftFile key={file.key} ctx={ctx} file={file} index={index} signal={signal} />
            ))}
          </div>
          <div
            id="suggestions"
            className="suggestions"
            role="listbox"
            aria-label="Input suggestions"
            ref={suggestions}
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
