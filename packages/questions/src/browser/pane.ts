import type { Context } from 'mini-harness/cordis';
import { type Answer, type QuestionBatch, callKey, maxCustomLength } from '../shared/questions.ts';
import { labels } from './labels.ts';

export interface Draft {
  page: number;
  answers: (Answer | undefined)[];
  open: boolean;
}

export function createPane(
  ctx: Context,
  batch: QuestionBatch,
  draft: Draft,
  submit: (answers: Answer[]) => Promise<void>,
) {
  const { miniPrimitives: ui } = ctx;
  const title = document.createElement('strong');
  const body = document.createElement('div');
  body.className = 'question-pane-body ui-stack';
  const pane = ui.disclosurePane(title, body);
  pane.open = draft.open;
  pane.ontoggle = () => (draft.open = pane.open);

  const countdown = document.createElement('span');
  countdown.className = 'ui-meta';
  countdown.setAttribute('role', 'timer');
  const page = document.createElement('fieldset');
  page.className = 'question-page ui-stack';
  const nav = document.createElement('div');
  nav.className = 'question-pagination ui-row';
  const previous = ui.iconButton(labels.previous, { path: 'm15 5-7 7 7 7' });
  const next = ui.iconButton(labels.next, 'chevron');
  const position = document.createElement('span');
  nav.append(previous, position, next);
  nav.hidden = batch.questions.length === 1;
  previous.onclick = () => {
    draft.page--;
    renderPage();
  };
  next.onclick = () => {
    draft.page++;
    renderPage();
  };

  const actions = document.createElement('div');
  actions.className = 'ui-row ui-wrap';
  const recommended = ui.button(labels.useRecommended);
  const skipAll = ui.button(labels.skipAll, 'quiet');
  const send = ui.button(labels.submit, 'primary');
  actions.append(recommended, skipAll, send);
  const status = ui.status('');
  const error = ui.status('', 'alert');
  body.append(countdown, status, page, nav, actions, error);

  let current = batch;
  let blocked = false;
  let sending = false;

  function renderActions() {
    recommended.disabled = skipAll.disabled = send.disabled = sending || blocked;
    send.disabled ||= draft.answers.some((answer) => answer === undefined);
  }

  async function answer(answers: Answer[]) {
    sending = true;
    error.textContent = '';
    renderActions();
    try {
      await submit(answers);
    } catch (failure) {
      error.textContent = failure instanceof Error ? failure.message : String(failure);
    } finally {
      sending = false;
      renderActions();
    }
  }

  recommended.onclick = () =>
    void answer(batch.questions.map(({ recommended }) => ({ options: recommended })));
  skipAll.onclick = () => void answer(batch.questions.map(() => null));
  send.onclick = () => {
    if (draft.answers.every((value) => value !== undefined)) void answer(draft.answers);
  };

  function renderPage() {
    const index = draft.page;
    const question = batch.questions[index];
    const value = draft.answers[index];
    const legend = document.createElement('legend');
    legend.textContent = question.text;
    const single = question.selection === 'single';
    const hint = ui.status(value === null ? labels.skipped : single ? labels.pickOne : labels.pickMany);
    const skip = ui.button(value === null ? labels.undoSkip : labels.skip, 'quiet');
    skip.onclick = () => {
      draft.answers[index] = value === null ? undefined : null;
      renderPage();
    };
    page.replaceChildren(legend, hint);
    previous.disabled = index === 0;
    next.disabled = index === batch.questions.length - 1;
    position.textContent = index + 1 + ' / ' + batch.questions.length;
    if (value !== null) {
      const custom = document.createElement('input');
      custom.type = 'text';
      custom.maxLength = maxCustomLength;
      custom.value = value?.custom ?? '';
      const choices = question.options.map((option, index) => ({ ...option, index }));
      choices.sort(
        (a, b) =>
          Number(question.recommended.includes(b.index)) - Number(question.recommended.includes(a.index)),
      );
      const inputs = choices.map(({ label, description, index: option }) => {
        const control = document.createElement('input');
        control.type = single ? 'radio' : 'checkbox';
        control.name = callKey(batch);
        control.checked = value?.options.includes(option) ?? false;
        const text = document.createElement('span');
        text.textContent = label + (question.recommended.includes(option) ? ' · ' + labels.recommended : '');
        if (description) {
          const detail = document.createElement('small');
          detail.className = 'ui-meta';
          detail.textContent = description;
          text.append(detail);
        }
        const row = document.createElement('label');
        row.className = 'question-option';
        row.append(control, text);
        page.append(row);
        control.onchange = () => {
          if (single) custom.value = '';
          updateDraft();
        };
        return { control, option };
      });
      const updateDraft = () => {
        const options = inputs.filter(({ control }) => control.checked).map(({ option }) => option);
        const text = custom.value.trim();
        draft.answers[index] = options.length || text ? { options, custom: text || undefined } : undefined;
        renderActions();
      };
      custom.oninput = () => {
        if (single && custom.value.trim()) for (const { control } of inputs) control.checked = false;
        updateDraft();
      };
      page.append(ui.field(labels.other, custom));
    }
    page.append(skip);
    renderActions();
  }

  function tick(now: number) {
    const remaining =
      current.state === 'waiting' ? Math.max(0, Math.ceil((current.deadline - now) / 1000)) : 0;
    const text = remaining ? labels.waiting + ' · ' + remaining + ' s' : '';
    if (countdown.textContent !== text) countdown.textContent = text;
    countdown.hidden = !remaining;
  }

  function update(next: QuestionBatch, restricted: boolean) {
    current = next;
    blocked = restricted;
    title.textContent = labels.questions + ' · ' + batch.questions.length + ' · ' + labels[next.state];
    const queued = next.state === 'queued';
    status.textContent = queued ? labels.queued : blocked ? labels.blocked : '';
    status.hidden = !status.textContent;
    page.hidden = actions.hidden = queued;
    nav.hidden = queued || batch.questions.length === 1;
    renderActions();
  }

  renderPage();
  return { pane, update, tick };
}
