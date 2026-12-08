import { useSyncExternalStore } from 'react';
import { onView } from '@mini-harness/ui-runtime/view-events';
import { Button, button, field } from '@mini-harness/ui-components';
import type { Context } from 'mini-harness/cordis';
import type {} from '@mini-harness/conversation/browser/composer-api';
import type {} from '@mini-harness/conversation/browser/session-data';
import type {} from '@mini-harness/conversation/browser/selection';
import { toolCard, type ToolView } from '@mini-harness/conversation/browser/tool-record';
import { toolRecordId, toolRecordOwner } from '@mini-harness/conversation-execution/tool-record';
import type {} from '@mini-harness/settings/browser/api';
import { bindFormSubmit, fromMarkup } from '@mini-harness/ui-components';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { type QuestionsSnapshot, toolName, waitSeconds } from '../shared/questions.ts';
import { createPane, questionStatus, type Draft } from './pane.ts';

function registerSettings(ctx: Context) {
  const configuration = browserPluginSettings(ctx);
  ctx.miniSettingsRegistry.registerPlugin(browserPluginId(ctx), () => {
    const form = fromMarkup<HTMLFormElement>('<form class="ui-stack"></form>');
    const input = fromMarkup<HTMLInputElement>('<input type="number" required>');
    input.min = String(waitSeconds.minimum);
    input.max = String(waitSeconds.maximum);
    input.valueAsNumber = configuration.get<number>('waitSeconds');
    const save = button('Save configuration', 'primary');
    save.type = 'submit';
    form.append(
      field('Time to wait for an answer (seconds)', input),
      save,
      bindFormSubmit(form, save, () => configuration.patch({ waitSeconds: input.valueAsNumber }), 'Saved.'),
    );
    return form;
  });
}

async function setup(ctx: Context) {
  const { miniSelection: selection } = ctx;
  const signal = ctx.fiber.signal;
  const path = (id: string) => '/sessions/' + encodeURIComponent(id) + '/questions';
  const store = new RemoteStore(async () => {
    const id = selection.activeConversation;
    if (!id) return null;
    const visit = selection.signal;
    try {
      const snapshot = await browserRequest<QuestionsSnapshot>(ctx, path(id), { signal: visit });
      return { ...snapshot, id, received: performance.now() };
    } catch (error) {
      if (visit.aborted) return null;
      throw error;
    }
  });
  const refresh = () => void store.refresh().catch((error) => ctx.emit('conversation/feedback', error));
  const drafts = new Map<string, Map<string, Draft>>();
  ctx.on('selection/changed', refresh);
  ctx.miniSessions.subscribe(() => {
    for (const id of drafts.keys()) if (!ctx.miniSessions.find(id)) drafts.delete(id);
  }, signal);

  ctx.miniProjections.register('questions', {
    sync(_revision, _reconnect, id) {
      if (!id || id === selection.activeConversation) return store.refresh();
    },
  });
  ctx.inject(['miniSettingsRegistry'], registerSettings);
  await store.refresh();
  if (signal.aborted) return;

  const paneId = (recordId: string) => 'question-pane-' + encodeURIComponent(recordId);
  ctx.miniSlots.register('conversation.composer-header', (signal) => {
    const list = fromMarkup('<div class="ui-stack"></div>');
    const panes = new Map<string, ReturnType<typeof createPane>>();
    const tick = () => {
      const snapshot = store.get();
      if (!snapshot) return;
      const now = snapshot.time + performance.now() - snapshot.received;
      for (const view of panes.values()) view.tick(now);
    };
    function render() {
      const visible = new Set<string>();
      const snapshot = store.get();
      if (snapshot && snapshot.id === selection.activeConversation) {
        const { id, batches, blocked } = snapshot;
        const answers = drafts.get(id) ?? new Map<string, Draft>();
        for (const batch of batches) {
          const { runId, callId } = batch;
          const key = toolRecordId(runId, callId);
          if (batch.state === 'answered') answers.delete(key);
          if (batch.state === 'answered' || batch.state === 'closed') continue;
          visible.add(key);
          let view = panes.get(key);
          if (!view) {
            const draft = answers.get(key) ?? {
              page: 0,
              answers: batch.questions.map(() => undefined),
              open: visible.size === 1,
            };
            answers.set(key, draft);
            view = createPane(batch, draft, (answers) =>
              browserRequest<void>(ctx, path(id), payload('POST', { runId, callId, answers })),
            );
            view.pane.id = paneId(key);
            panes.set(key, view);
            list.append(view.pane);
          }
          view.update(batch, blocked);
          view.tick(snapshot.time + performance.now() - snapshot.received);
        }
        if (answers.size) drafts.set(id, answers);
        else drafts.delete(id);
      }
      for (const [key, view] of panes) {
        if (visible.has(key)) continue;
        view.pane.remove();
        panes.delete(key);
      }
      list.hidden = !panes.size;
    }
    store.subscribe(render, signal);
    onView(ctx, signal, 'selection/changed', render);
    const timer = setInterval(tick, 250);
    signal.addEventListener('abort', () => clearInterval(timer), { once: true });
    render();
    return list;
  });
  ctx.miniMessages.registerRecord(
    toolRecordOwner,
    toolName,
    toolCard({
      input: () => null,
      output: (tool, { record, sessionId, signal }) => (
        <QuestionResult tool={tool} id={record.id} sessionId={sessionId} signal={signal} />
      ),
      status: (tool, { record, sessionId }) => (
        <QuestionStatus id={record.id} sessionId={sessionId} running={tool.state === 'running'} />
      ),
    }),
  );

  function readBatch(id: string, sessionId: string) {
    const snapshot = store.get();
    return snapshot?.id === sessionId
      ? snapshot.batches.find(({ runId, callId }) => toolRecordId(runId, callId) === id)
      : undefined;
  }
  function QuestionStatus({ id, sessionId, running }: { id: string; sessionId: string; running: boolean }) {
    const batch = useSyncExternalStore(store.subscribe, () => readBatch(id, sessionId));
    return questionStatus[batch?.state ?? (running ? 'waiting' : 'closed')];
  }
  function QuestionResult({
    tool,
    id,
    sessionId,
    signal,
  }: {
    tool: ToolView;
    id: string;
    sessionId: string;
    signal: AbortSignal;
  }) {
    const batch = useSyncExternalStore(store.subscribe, () => readBatch(id, sessionId));
    const text = batch
      ? batch.state === 'answered'
        ? batch.reply
        : batch.questions.map(({ text }) => text).join('\n\n')
      : tool.content?.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    return (
      <div>
        <div className="question-reply" hidden={!text}>
          {text}
        </div>
        {(batch?.state === 'waiting' || batch?.state === 'pending') && (
          <Button
            onClick={() => {
              if (signal.aborted) return;
              const pane = document.getElementById(paneId(id)) as HTMLDetailsElement | null;
              if (!pane) return;
              pane.open = true;
              pane.scrollIntoView({ block: 'nearest' });
              pane.querySelector('summary')?.focus({ preventScroll: true });
            }}
          >
            Open questions
          </Button>
        )}
      </div>
    );
  }
}

export default {
  inject: ['miniSelection', 'miniSessions', 'miniProjections', 'miniSlots', 'miniMessages'],
  apply: setup,
};
