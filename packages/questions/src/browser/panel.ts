import type { Context } from 'mini-harness/cordis';
import { disclosurePanel } from '@mini-harness/ui-primitives/disclosure-stack';
import { button, field } from '@mini-harness/ui-primitives/primitives';
import type { Answer, QuestionRequest } from '../shared/api.ts';
import { validAnswer } from '../shared/answers.ts';
import { questionCall } from '../shared/tool-result.ts';

export const questionPanelId = (id: string) => 'question-' + id;

export function questionPanel(ctx: Context, request: QuestionRequest, signal: AbortSignal) {
  const data = ctx.miniQuestions;
  const draft = data.draft(request);
  const { questions, requestId } = request;
  const body = document.createElement('div');
  body.className = 'question-content ui-stack';
  const expiry = document.createElement('div');
  expiry.className = 'ui-meta';
  const question = document.createElement('fieldset');
  question.className = 'question-fields ui-stack';
  const actions = document.createElement('div');
  actions.className = 'question-actions';
  const previous = button('Previous');
  const next = button('Next');
  const skip = button('Skip this question', 'quiet');
  const decline = button('Decline', 'quiet');
  const submit = button('Submit answers', 'primary');
  const status = document.createElement('div');
  status.className = 'ui-meta';
  status.setAttribute('role', 'status');
  let saving = false;

  const call = questionCall(request.metadata);
  const mode = call?.mode === 'blocking' ? 'Waiting for your answer · ' : '';
  const countdown = () => {
    const remaining = Math.max(0, Math.ceil((request.expiresAt - Date.now()) / 1000));
    const minutes = Math.floor(remaining / 60);
    const seconds = String(remaining % 60).padStart(2, '0');
    expiry.textContent = mode + (remaining ? minutes + ':' + seconds + ' remaining' : 'Time expired');
  };
  countdown();
  let timer: number | undefined;
  const stopCountdown = () => window.clearInterval(timer);
  signal.addEventListener('abort', stopCountdown, { once: true });

  function batch() {
    const answers: Answer[] = [];
    for (const item of questions) {
      const answer = draft.answers.get(item.id);
      if (!answer || !validAnswer(item, answer)) return;
      answers.push(answer);
    }
    return answers;
  }

  function updateActions() {
    question.disabled = saving;
    previous.disabled = saving || draft.page === 0;
    next.disabled = saving || draft.page === questions.length - 1;
    skip.disabled = decline.disabled = saving;
    submit.disabled = saving || !batch();
  }

  function render() {
    const item = questions[draft.page];
    const saved = draft.answers.get(item.id);
    const skipped = saved && 'skipped' in saved;
    const answer = saved && !('skipped' in saved) ? saved : undefined;
    const legend = document.createElement('legend');
    legend.textContent = item.text;
    const text = document.createElement('textarea');
    text.rows = 2;
    text.value = answer?.text ?? '';
    text.disabled = Boolean(skipped);
    const inputs = item.options.map(({ label, description }, index) => {
      const option = document.createElement('label');
      option.className = 'question-option';
      const input = document.createElement('input');
      input.type = item.selection === 'single' ? 'radio' : 'checkbox';
      input.name = requestId;
      input.checked = answer?.selection.includes(index) ?? false;
      input.disabled = Boolean(skipped);
      input.onchange = () => {
        if (item.selection === 'single') text.value = '';
        save();
      };
      const caption = document.createElement('span');
      caption.textContent = label;
      if (description) {
        const hint = document.createElement('small');
        hint.className = 'ui-meta';
        hint.textContent = description;
        caption.append(hint);
      }
      option.append(input, caption);
      return { input, option };
    });

    function save() {
      const selection = inputs.flatMap(({ input }, index) => (input.checked ? [index] : []));
      draft.answers.set(item.id, { questionId: item.id, selection, text: text.value });
      updateActions();
    }

    text.oninput = () => {
      if (item.selection === 'single' && text.value.trim())
        for (const { input } of inputs) input.checked = false;
      save();
    };
    question.replaceChildren(
      legend,
      ...inputs.map(({ option }) => option),
      field(inputs.length ? 'Your own answer' : 'Your answer', text),
    );
    if (skipped) {
      const note = document.createElement('div');
      note.className = 'ui-meta';
      note.textContent = 'Skipped';
      question.append(note);
    }
    skip.textContent = skipped ? 'Undo skip' : 'Skip this question';
    skip.onclick = () => {
      if (skipped) draft.answers.delete(item.id);
      else draft.answers.set(item.id, { questionId: item.id, skipped: true });
      render();
    };
    status.textContent = questions.length > 1 ? draft.page + 1 + ' / ' + questions.length : '';
    updateActions();
  }

  async function decide(action: () => Promise<void>) {
    saving = true;
    updateActions();
    try {
      await action();
    } catch (error) {
      if (!signal.aborted) ctx.emit('conversation/feedback', error);
    } finally {
      saving = false;
      if (!signal.aborted) updateActions();
    }
  }
  previous.onclick = () => {
    draft.page--;
    render();
  };
  next.onclick = () => {
    draft.page++;
    render();
  };
  decline.onclick = () => void decide(() => data.decline(request));
  submit.onclick = () => {
    const answers = batch();
    if (answers) void decide(() => data.answer(request, answers));
  };
  if (questions.length > 1) actions.append(previous, status, next);
  actions.append(skip, decline, submit);
  body.append(expiry, question, actions);
  const panel = disclosurePanel(questions.length === 1 ? 'User question' : 'User questions', body);
  panel.id = questionPanelId(requestId);
  panel.addEventListener(
    'toggle',
    () => {
      stopCountdown();
      if (!panel.open) return;
      countdown();
      timer = window.setInterval(countdown, 1000);
    },
    { signal },
  );
  render();
  return panel;
}
