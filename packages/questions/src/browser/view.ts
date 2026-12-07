import type { Context, Plugin } from 'mini-harness/cordis';
import { toolCard, toolRecordOwner } from '@mini-harness/conversation/browser/tool-record';
import { revealDisclosure } from '@mini-harness/ui-primitives/disclosure-stack';
import { button } from '@mini-harness/ui-primitives/primitives';
import type { CloseReason, QuestionRequest } from '../shared/api.ts';
import { questionCall } from '../shared/tool-result.ts';
import { questionPanel, questionPanelId } from './panel.ts';

const closedLabels: Record<CloseReason, string> = {
  declined: 'Declined',
  timeout: 'Expired',
  model: 'Closed by the agent',
  cancelled: 'Run cancelled',
  interrupted: 'Run interrupted',
  branch_changed: 'Conversation branch changed',
  plugin_disabled: 'Plugin disabled',
};

function renderHistory(node: HTMLElement, request: QuestionRequest) {
  const { end } = request;
  const status = document.createElement('strong');
  status.textContent = !end
    ? 'Awaiting answer'
    : end.type === 'question.answered'
      ? 'Answered'
      : closedLabels[end.reason];
  const items = document.createElement('dl');
  const answers = new Map(
    end?.type === 'question.answered' ? end.answers.map((answer) => [answer.questionId, answer]) : [],
  );
  for (const question of request.questions) {
    const title = document.createElement('dt');
    title.textContent = question.text;
    items.append(title);
    const answer = answers.get(question.id);
    if (answer) {
      const value = document.createElement('dd');
      value.textContent =
        'skipped' in answer
          ? 'Skipped'
          : [...answer.selection.map((index) => question.options[index].label), answer.text]
              .filter(Boolean)
              .join('\n');
      items.append(value);
    }
  }
  node.replaceChildren(status, items);
  if (end) return;
  const show = button('Show question', 'quiet');
  show.onclick = () => {
    const panel = document.getElementById(questionPanelId(request.requestId));
    if (panel instanceof HTMLDetailsElement) revealDisclosure(panel);
  };
  node.append(show);
}

function setup(ctx: Context) {
  const { miniSelection: selection, miniQuestions: data, miniSlots: slots } = ctx;
  const signal = ctx.fiber.signal;
  const panels = new Map<string, () => void>();
  function renderPanels() {
    const id = selection.activeConversation;
    const pending = id ? data.list(id).filter((request) => !request.end) : [];
    const ids = new Set(pending.map(({ requestId }) => requestId));
    for (const [id, remove] of panels) {
      if (ids.has(id)) continue;
      remove();
      panels.delete(id);
    }
    for (const request of pending) {
      if (panels.has(request.requestId)) continue;
      const order = questionCall(request.metadata)?.mode === 'blocking' ? 0 : 1;
      panels.set(
        request.requestId,
        slots.register(
          'conversation.composer-panels',
          (panelSignal) => questionPanel(ctx, request, panelSignal),
          { order },
        ),
      );
    }
  }
  ctx.effect(() => () => {
    for (const remove of panels.values()) remove();
    panels.clear();
  });
  data.subscribe(renderPanels, signal);
  selection.subscribe(renderPanels, signal);
  renderPanels();

  for (const name of ['ask_user_question', 'close_question']) {
    ctx.effect(() =>
      ctx.miniMessages.registerRecord(toolRecordOwner, name, (record, context) =>
        toolCard({
          output(tool, signal) {
            const requestId = tool.details?.requestId;
            const lookup = () =>
              name === 'ask_user_question'
                ? data.forTool(context.sessionId, record.id)
                : data.list(context.sessionId).find((request) => request.requestId === requestId);
            const node = document.createElement('div');
            node.className = 'question-history ui-stack';
            const render = () => {
              const request = lookup();
              if (request) renderHistory(node, request);
              else {
                node.textContent =
                  tool.content?.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n') ?? '';
              }
            };
            render();
            data.subscribe(render, signal);
            return node;
          },
        })(record, context),
      ),
    );
  }
}

export default {
  inject: ['miniQuestions', 'miniMessages', 'miniSelection', 'miniSlots'],
  apply: setup,
} satisfies Plugin.Object;
