import type { Context } from 'mini-harness/cordis';
import type {} from '@mini-harness/conversation/browser/composer-api';
import type {} from '@mini-harness/conversation/browser/session-data';
import type {} from '@mini-harness/conversation/browser/selection';
import { toolCard } from '@mini-harness/conversation/browser/tool-record';
import { toolRecordId, toolRecordOwner } from '@mini-harness/conversation-execution/tool-record';
import type {} from '@mini-harness/settings/browser/api';
import { bindFormSubmit } from '@mini-harness/ui-primitives/primitives';
import { browserRequest, payload } from '@mini-harness/ui-runtime/http';
import { browserPluginId, browserPluginSettings } from '@mini-harness/ui-runtime/plugin-settings';
import { RemoteStore } from '@mini-harness/ui-runtime/remote-store';
import { type QuestionsSnapshot, toolName, waitSeconds, callKey } from '../shared/questions.ts';
import { createPane, type Draft } from './pane.ts';
import { labels } from './labels.ts';

function registerSettings(ctx: Context) {
  const configuration = browserPluginSettings(ctx);
  ctx.effect(() =>
    ctx.miniSettingsRegistry.registerPlugin(browserPluginId(ctx), () => {
      const form = document.createElement('form');
      form.className = 'ui-stack';
      const input = document.createElement('input');
      input.type = 'number';
      input.required = true;
      input.min = String(waitSeconds.minimum);
      input.max = String(waitSeconds.maximum);
      input.valueAsNumber = configuration.get<number>('waitSeconds');
      const save = ctx.miniPrimitives.button(labels.save, 'primary');
      save.type = 'submit';
      form.append(
        ctx.miniPrimitives.field(labels.waitSeconds, input),
        save,
        bindFormSubmit(
          form,
          save,
          () => configuration.patch({ waitSeconds: input.valueAsNumber }),
          labels.saved,
        ),
      );
      return form;
    }),
  );
}

function setup(ctx: Context) {
  ctx.on('internal/update', () => {});
  const { miniSelection: selection } = ctx;
  const signal = ctx.fiber.signal;
  const path = (id: string) => '/sessions/' + encodeURIComponent(id) + '/questions';
  const store = new RemoteStore(async () => {
    const id = selection.activeConversation;
    const visit = selection.signal;
    if (!id) return {};
    try {
      const snapshot = await browserRequest<QuestionsSnapshot>(ctx, path(id), { signal: visit });
      return { id, snapshot, clock: { server: snapshot.time, received: performance.now() } };
    } catch (error) {
      if (visit.aborted) return {};
      throw error;
    }
  });
  const refresh = () => void store.refresh().catch((error) => ctx.emit('conversation/feedback', error));
  const drafts = new Map<string, Map<string, Draft>>();
  const panes = new Map<string, ReturnType<typeof createPane>>();
  selection.subscribe(refresh, signal);
  ctx.miniSessions.subscribe(() => {
    for (const id of drafts.keys()) if (!ctx.miniSessions.find(id)) drafts.delete(id);
  }, signal);

  ctx.effect(() =>
    ctx.miniProjections.register('questions', {
      sync(_revision, _reconnect, id) {
        if (!id || id === selection.activeConversation) return store.refresh();
      },
    }),
  );
  // Seed the store before mounting consumers, including when a conversation is already selected.
  const mount = async () => {
    await store.refresh();
    if (signal.aborted) return;
    ctx.effect(() =>
      ctx.miniSlots.register('conversation.composer-header', (signal) => {
        const list = document.createElement('div');
        list.className = 'ui-stack';
        let selected: string | undefined;
        const tick = () => {
          const clock = store.get().clock;
          if (!clock) return;
          const now = clock.server + performance.now() - clock.received;
          for (const view of panes.values()) view.tick(now);
        };
        function render() {
          const current = store.get();
          const id = selection.activeConversation;
          if (id !== selected) {
            list.replaceChildren();
            panes.clear();
            selected = id;
          }
          if (!id || current.id !== id || !current.snapshot) return;
          let answers = drafts.get(id);
          if (!answers) drafts.set(id, (answers = new Map()));
          const batches = current.snapshot.batches;
          const visible = new Set<string>();
          for (const batch of batches) {
            const key = callKey(batch);
            if (batch.state === 'answered') answers.delete(key);
            if (batch.state === 'answered' || batch.state === 'closed') continue;
            visible.add(key);
            let view = panes.get(key);
            if (!view) {
              let draft = answers.get(key);
              if (!draft) {
                draft = { page: 0, answers: batch.questions.map(() => undefined), open: !panes.size };
                answers.set(key, draft);
              }
              view = createPane(ctx, batch, draft, async (answers) => {
                if (id !== selection.activeConversation) return;
                try {
                  await browserRequest(ctx, path(id), {
                    ...payload('POST', { runId: batch.runId, callId: batch.callId, answers }),
                  });
                } finally {
                  refresh();
                }
              });
              panes.set(key, view);
              list.append(view.pane);
            }
            view.update(batch, current.snapshot.blocked);
          }
          for (const [key, view] of panes) {
            if (visible.has(key)) continue;
            view.pane.remove();
            panes.delete(key);
          }
          tick();
        }
        store.subscribe(render, signal);
        selection.subscribe(render, signal);
        const timer = window.setInterval(tick, 250);
        signal.addEventListener(
          'abort',
          () => {
            clearInterval(timer);
            panes.clear();
          },
          { once: true },
        );
        render();
        return list;
      }),
    );
    ctx.effect(() =>
      ctx.miniMessages.registerRecord(toolRecordOwner, toolName, (record, context) => {
        const find = () => {
          const { id, snapshot } = store.get();
          if (id !== context.sessionId) return;
          return snapshot?.batches.find(({ runId, callId }) => toolRecordId(runId, callId) === record.id);
        };
        return toolCard({
          status: (tool, signal) => {
            const node = document.createElement('span');
            const render = () => {
              const batch = find();
              node.textContent = batch
                ? labels[batch.state]
                : tool.state === 'running'
                  ? labels.waiting
                  : labels.closed;
            };
            store.subscribe(render, signal);
            render();
            return node;
          },
          input: () => null,
          output: (tool, signal) => {
            const node = document.createElement('div');
            const render = () => {
              node.replaceChildren();
              const batch = find();
              if (!batch || batch.state === 'answered') {
                const text =
                  batch?.reply ??
                  tool.content?.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
                if (text) {
                  const reply = document.createElement('div');
                  reply.className = 'question-reply';
                  reply.textContent = text;
                  node.append(reply);
                }
                return;
              }
              for (const question of batch.questions) {
                const text = document.createElement('p');
                text.textContent = question.text;
                node.append(text);
              }
              if (batch.state === 'closed' || batch.state === 'queued') return;
              const open = ctx.miniPrimitives.button(labels.open);
              open.onclick = () => {
                const pane = panes.get(callKey(batch))?.pane;
                if (!pane) return;
                pane.open = true;
                pane.scrollIntoView({ block: 'nearest' });
                pane.querySelector('summary')?.focus({ preventScroll: true });
              };
              node.append(open);
            };
            store.subscribe(render, signal);
            render();
            return node;
          },
        })(record, context);
      }),
    );
  };
  ctx.inject(['miniSettingsRegistry'], registerSettings);
  return mount();
}

export default {
  inject: ['miniSelection', 'miniSessions', 'miniProjections', 'miniSlots', 'miniPrimitives', 'miniMessages'],
  apply: setup,
};
