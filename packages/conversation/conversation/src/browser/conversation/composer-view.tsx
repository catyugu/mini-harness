import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { onView } from '@mini-harness/ui-runtime/view-events';
import { IconButton, overflowActions } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import { promptEditor } from './prompt-editor.ts';
import { createComposer, createSendButton } from './composer.ts';
import { isRunning } from '@mini-harness/conversation-execution/stream';

export function registerComposer(ctx: Context) {
  const { miniRunProjection: runs, miniComposer: model, miniSelection: selection } = ctx;
  const subscribeRun = (listener: () => void) => runs.subscribe(['run', 'status', 'history'], listener);
  const openFile = (path: string) => {
    const workspaceId = selection.scope()?.workspaceId;
    if (workspaceId) ctx.get('miniFilePreview')?.open({ kind: 'workspace', workspaceId, path }, 'sidebar');
  };
  const report = (error: unknown) => ctx.emit('conversation/feedback', error);

  ctx.miniSlots.registerView(
    'conversation.composer-view',
    function Composer({ signal }) {
      const draft = useSyncExternalStore(model.subscribe, model.draft);
      const run = useSyncExternalStore(subscribeRun, runs.get);
      const form = useRef<HTMLFormElement>(null);
      const attachments = useRef<HTMLDivElement>(null);
      const suggestions = useRef<HTMLDivElement>(null);
      const editorHost = useRef<HTMLDivElement>(null);
      const toolsHost = useRef<HTMLDivElement>(null);
      const policy = useRef<HTMLDivElement>(null);
      const delivery = useRef<HTMLDivElement>(null);
      const primary = useRef<HTMLDivElement>(null);
      const submit = useRef<HTMLDivElement>(null);
      const controller = useRef<ReturnType<typeof createComposer>>(null);
      const [dragging, setDragging] = useState(false);

      useLayoutEffect(() => {
        const lifetime = new AbortController();
        const own = AbortSignal.any([signal, lifetime.signal]);
        const editor = promptEditor(editorHost.current!, openFile, own);
        const ui = createComposer(
          ctx,
          form.current!,
          attachments.current!,
          suggestions.current!,
          editor,
          own,
        );
        controller.current = ui;
        const tools = overflowActions(toolsHost.current!, 'More composer controls', own);
        const cleanup = [
          ctx.miniSlots.define('conversation.composer-policy', policy.current!, 'single'),
          ctx.miniSlots.define('conversation.composer-delivery', delivery.current!, 'single'),
          ctx.miniSlots.define('conversation.composer-primary', primary.current!, 'single'),
          ctx.miniSlots.define('conversation.composer-submit', submit.current!, 'single'),
          ctx.miniSlots.define('conversation.composer', tools),
          ctx.miniSlots.register(
            'conversation.composer-submit',
            (signal) => createSendButton(ctx, signal).node,
            { key: 'send' },
          ),
        ];
        own.addEventListener(
          'abort',
          () => {
            for (const release of cleanup.reverse()) release();
          },
          { once: true },
        );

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
          ui.render();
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
          <div id="attachments" className="attachments" ref={attachments} />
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
              <div id="composerPolicy" ref={policy} />
              <div id="composerTools" className="ui-fill" ref={toolsHost} />
            </div>
            <div className="composer-secondary ui-row">
              <div id="composerPrimary" className="ui-row" ref={primary} />
              <div id="composerDelivery" ref={delivery} />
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
                <div id="composerSubmit" ref={submit} />
              </div>
            </div>
          </div>
        </form>
      );
    },
    { key: 'composer' },
  );
}
